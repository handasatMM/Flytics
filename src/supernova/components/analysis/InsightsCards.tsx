import { useMemo } from 'react';
import type { SupernovaDataset } from '../../lib/types';
import { binnedAggregate, concatFinite, findPeak, pearson, summary } from '../../../lib/analysis/stats';
import { useSupernovaAnalysisStore } from '../../features/analysis/store';
import { MlInsightsBlock } from './MlInsightsBlock';

type Props = { aircraftList: SupernovaDataset[]; onOpenDisconnections?: () => void };

type Insight = { title: string; value: string; detail: string; tone: 'good' | 'warn' | 'bad' | 'neutral' };

/**
 * Supernova's Insights section. The model-based ranking leads
 * (MlInsightsBlock). Under it are plain-language rule-based checks: the
 * counterpart to satcom's, built around altitude vs. link-quality bands and
 * obstruction correlation instead of roll.
 */
export function InsightsCards({ aircraftList, onOpenDisconnections }: Props) {
  const signal = useSupernovaAnalysisStore((s) => s.signal);

  const insights = useMemo<Insight[]>(() => {
    if (aircraftList.length === 0) return [];

    const pickSignal = (a: SupernovaDataset) => {
      if (signal === 'downloadMbps') return a.raw.downloadMbps;
      if (signal === 'latencyMs') return a.raw.latencyMs;
      return a.raw.signalQuality;
    };

    const out: Insight[] = [];
    const alt = concatFinite(aircraftList.map((a) => a.raw.altitude));
    const sig = concatFinite(aircraftList.map((a) => pickSignal(a)));

    const bins = binnedAggregate(alt, sig, { min: 0, max: 15_000, binCount: 40 });
    const { peak, leftEdge, rightEdge } = findPeak(bins);
    if (peak && leftEdge !== null && rightEdge !== null) {
      out.push({
        title: 'Best altitude band',
        value: `${leftEdge.toFixed(0)} → ${rightEdge.toFixed(0)} m`,
        detail: `Peak near ${peak.binCenter.toFixed(0)} m · mean ${peak.mean.toFixed(2)}`,
        tone: 'good',
      });
    }

    const lowAlt: number[] = [];
    const hiAlt: number[] = [];
    for (let i = 0; i < sig.length; i++) {
      const a = alt[i];
      const v = sig[i];
      if (!Number.isFinite(a) || !Number.isFinite(v)) continue;
      if (a < 500) lowAlt.push(v);
      else if (a > 3000) hiAlt.push(v);
    }
    if (lowAlt.length > 50 && hiAlt.length > 50) {
      const delta = summary(hiAlt).mean - summary(lowAlt).mean;
      const unit = signal === 'latencyMs' ? 'ms' : signal === 'downloadMbps' ? 'Mbps' : '%';
      out.push({
        title: 'High vs low altitude',
        value: `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} ${unit}`,
        detail: `Above 3000 m (${hiAlt.length.toLocaleString()} samples) vs below 500 m (${lowAlt.length.toLocaleString()}).`,
        tone: signal === 'latencyMs'
          ? (delta > 20 ? 'bad' : 'neutral')
          : (delta < -5 ? 'bad' : 'good'),
      });
    }

    const obs = concatFinite(aircraftList.map((a) => a.raw.obstructions));
    const r = pearson(obs, sig);
    if (Number.isFinite(r)) {
      out.push({
        title: 'Obstructions ↔ metric',
        value: r.toFixed(3),
        detail: Math.abs(r) < 0.1
          ? 'Weak linear link between obstructions and this metric.'
          : r < 0
            ? 'Higher obstruction → lower signal / higher latency.'
            : 'Obstructions and metric trend together — check data quality.',
        tone: r < -0.3 ? 'warn' : 'neutral',
      });
    }

    if (peak && leftEdge !== null && rightEdge !== null) {
      let inBand = 0;
      let total = 0;
      for (let i = 0; i < alt.length; i++) {
        const av = alt[i];
        const sv = sig[i];
        if (!Number.isFinite(av) || !Number.isFinite(sv)) continue;
        total++;
        if (av >= leftEdge && av < rightEdge) inBand++;
      }
      const pct = total > 0 ? (inBand / total) * 100 : NaN;
      out.push({
        title: 'Time in best altitude band',
        value: `${pct.toFixed(1)}%`,
        detail: `${inBand.toLocaleString()} of ${total.toLocaleString()} samples in the peak envelope.`,
        tone: pct > 70 ? 'good' : pct > 40 ? 'warn' : 'bad',
      });
    }

    if (aircraftList.length >= 2) {
      const perAircraft = aircraftList.map((a) => ({
        label: a.label,
        mean: summary(pickSignal(a)).mean,
      })).filter((x) => Number.isFinite(x.mean));
      if (perAircraft.length >= 2) {
        perAircraft.sort((a, b) => a.mean - b.mean);
        const worst = perAircraft[0];
        const best = perAircraft[perAircraft.length - 1];
        out.push({
          title: 'Spread across flights',
          value: `${(best.mean - worst.mean).toFixed(2)}`,
          detail: `Best: ${best.label} (${best.mean.toFixed(2)}) · Worst: ${worst.label} (${worst.mean.toFixed(2)})`,
          tone: best.mean - worst.mean > (signal === 'latencyMs' ? 30 : 15) ? 'warn' : 'neutral',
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
