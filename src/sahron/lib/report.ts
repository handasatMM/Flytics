import type { EChartsOption } from 'echarts';
import type { NumericSeries } from '../../flightdebrief/lib/apiTypes';
import type { ReportDashboardCard } from '../../flightdebrief/lib/pdfExport';
import { downsamplePairs } from '../../components/charts/base';
import type { SahronFlightBundle } from './types';
import { sahronRole } from './schema/roles';
import { SAHRON_TAB_LABELS, sahronTabBlocks, type SahronTabId, type TabBlock } from './tabBlocks';
import { fmt, fmtInt, fmtRows } from './format';

/**
 * The סהרון PDF report, chapter by chapter.
 *
 * Each chapter is the matching tab, described as report items: the tabs'
 * own block descriptions (tabBlocks.ts) for the four סהרון tabs, and the same
 * figures the overview, event log and personal dashboard show for the rest.
 * The server only lays the items out (pdf_report.py), so nothing about what
 * the report says is decided twice.
 *
 * Every chart is drawn against row number, never a clock — the same axis the
 * whole module uses (see xAxisMode.ts).
 */

export type ReportItem =
  | { type: 'heading'; text: string; hint?: string }
  | { type: 'kv'; rows: { label: string; value: string; hint?: string }[] }
  /** `height` is the printed chart's height in millimetres. */
  | { type: 'chart'; title: string; image: string; height: number }
  /** Columns in reading order (right to left); the server lays them out. */
  | { type: 'table'; columns: string[]; rows: string[][]; note?: string }
  | { type: 'note'; text: string };

export type ReportSection = { id: string; title: string; items: ReportItem[] };

export type SahronChapterId = 'overview' | 'eventlog' | SahronTabId | 'personaldashboard';

export const SAHRON_REPORT_CHAPTERS: { id: SahronChapterId; label: string }[] = [
  { id: 'overview', label: 'נתוני גיחה' },
  { id: 'eventlog', label: 'לוג אירועים' },
  { id: 'engine', label: SAHRON_TAB_LABELS.engine },
  { id: 'fuelsystem', label: SAHRON_TAB_LABELS.fuelsystem },
  { id: 'airdata', label: SAHRON_TAB_LABELS.airdata },
  { id: 'massbalance', label: SAHRON_TAB_LABELS.massbalance },
  { id: 'personaldashboard', label: 'דאשבורד אישי' },
];

type CaptureChart = (option: EChartsOption, width?: number, height?: number) => Promise<string>;

/** Dark enough to read on white, distinct in hue, and paired with a dash
 * pattern so series stay apart on a monochrome printer. */
const PRINT_COLORS = ['#1d4ed8', '#b45309', '#047857', '#9333ea', '#be123c'];
const DASHES = ['solid', 'dashed', 'dotted'] as const;
const CHART_POINTS = 2000;

const AXIS = {
  axisLine: { lineStyle: { color: '#000000' } },
  axisLabel: { color: '#000000', fontSize: 11 },
  axisTick: { lineStyle: { color: '#000000' } },
  splitLine: { lineStyle: { color: '#cccccc' } },
};

/** Row/value pairs, thinned to what a printed chart can resolve. */
function rowPairs(timeSec: NumericSeries, values: NumericSeries): [number, number][] {
  return downsamplePairs(Float64Array.from(timeSec as ArrayLike<number>), values as number[], CHART_POINTS);
}

/** One or more series on a row axis, as the tabs draw them. */
export function rowChartOption(series: { name: string; pairs: [number, number][] }[], yName?: string): EChartsOption {
  const multiple = series.length > 1;
  return {
    grid: { left: 64, right: 24, top: multiple ? 40 : 28, bottom: 44 },
    ...(multiple ? { legend: { top: 0, textStyle: { color: '#000000' }, data: series.map((s) => s.name) } } : {}),
    xAxis: {
      type: 'value', name: 'שורה', nameLocation: 'middle', nameGap: 26,
      nameTextStyle: { color: '#000000' }, min: 'dataMin', max: 'dataMax', ...AXIS,
    },
    yAxis: { type: 'value', name: yName, nameTextStyle: { color: '#000000' }, scale: true, ...AXIS },
    series: series.map((s, i) => ({
      type: 'line' as const, name: s.name, showSymbol: false, data: s.pairs,
      lineStyle: { color: PRINT_COLORS[i % PRINT_COLORS.length], width: 1.6, type: DASHES[i % DASHES.length] },
    })),
  };
}

const roleName = (roleId: string) => sahronRole(roleId)?.label ?? roleId;
const roleUnit = (roleId: string) => sahronRole(roleId)?.unit ?? undefined;

/** A chart of tab roles, or null when the file carried none of them. */
function roleChart(
  flight: SahronFlightBundle, roleIds: string[], heightPx: number, capture: CaptureChart,
): Promise<ReportItem> | null {
  const { seriesByRole } = flight.sahron;
  const present = roleIds.filter((id) => seriesByRole[id] !== undefined);
  if (present.length === 0) return null;
  const units = [...new Set(present.map(roleUnit).filter(Boolean))];
  const title = present.map((id) => roleName(id)).join(' · ') + (units.length === 1 ? ` (${units[0]})` : '');
  const option = rowChartOption(
    present.map((id) => ({ name: roleName(id), pairs: rowPairs(flight.raw.timeSec, seriesByRole[id]!) })),
    units.length === 1 ? units[0] : undefined,
  );
  // On screen a chart is 150-200px tall in a narrow panel; on paper the same
  // proportion of a page width reads well at about a third of that in mm.
  const heightMm = Math.round(Math.max(48, Math.min(70, heightPx / 3)));
  return capture(option, 900, Math.round(heightMm * 5.4)).then((image) => ({ type: 'chart', title, image, height: heightMm }));
}

/** A tab's blocks as report items. Charts render concurrently; order is kept. */
async function blocksToItems(flight: SahronFlightBundle, blocks: TabBlock[], capture: CaptureChart): Promise<ReportItem[]> {
  const pending: (ReportItem | Promise<ReportItem> | null)[] = blocks.map((block) => {
    switch (block.kind) {
      case 'section': return { type: 'heading', text: block.title, hint: block.hint };
      case 'tiles': return { type: 'kv', rows: block.tiles.map((t) => ({ label: t.label, value: t.value, hint: t.hint })) };
      case 'chart': return roleChart(flight, block.roleIds, block.height, capture);
      case 'roleStats':
        return block.stats.length === 0
          ? { type: 'note', text: 'אין עמודות עם נתונים בקטגוריה זו' }
          : {
            type: 'table',
            columns: ['מדד', 'מינימום', 'ממוצע', 'מקסימום'],
            rows: block.stats.map((s) => [
              s.unit ? `${s.label} (${s.unit})` : s.label, fmt(s.min), fmt(s.mean), fmt(s.max),
            ]),
          };
      case 'placeholder': return { type: 'note', text: block.text };
    }
  });
  return (await Promise.all(pending)).filter((x): x is ReportItem => x !== null);
}

/** The overview: the same tiles, phase shares and graphs as נתוני גיחה. */
async function overviewItems(flight: SahronFlightBundle, mapImage: string | undefined, capture: CaptureChart): Promise<ReportItem[]> {
  const s = flight.stats.overview;
  const items: ReportItem[] = [{
    type: 'kv',
    rows: [
      {
        label: 'אורך גיחה', value: `${fmtInt(s.rowCount)} שורות`,
        hint: `שורה ${fmtInt(s.takeoffTimeSec)} – ${fmtInt(s.landingTimeSec)}`,
      },
      { label: 'גובה מקסימלי', value: `${fmt(s.maxAltitudeFt, 0)} ft` },
      {
        label: 'מהירות קרקעית ממוצעת', value: `${fmt(s.avgGroundSpeedKmh, 0)} קשר`,
        hint: `מרבית ${fmt(s.maxSpeedKmh, 0)}`,
      },
      { label: 'צריכת דלק בגיחה', value: s.fuelUsedL == null ? '—' : `${fmt(s.fuelUsedL, 1)} L` },
      {
        label: 'מרחק גיחה', value: `${fmt(s.distanceKm, 1)} ק"מ`,
        hint: s.distanceSource === 'odometer' ? 'לפי מד המרחק בקובץ' : 'מחושב מהקואורדינטות',
      },
      { label: 'מתח מטוס ממוצע', value: s.avgBatteryV == null ? '—' : `${fmt(s.avgBatteryV, 2)} V` },
    ],
  }];

  const exceedances = flight.stats.exceedances;
  items.push({ type: 'heading', text: 'חריגות בגיחה' });
  if (exceedances.length === 0) items.push({ type: 'note', text: 'לא נרשמו חריגות מהספים שהוגדרו.' });
  else for (const ev of exceedances) items.push({ type: 'note', text: ev.label });

  // מצבי טיסה: each phase's share of the sortie, in rows.
  const phaseNames: Record<number, string> = { 1: 'נסיקה', 2: 'טיסה אופקית', 3: 'נחיתה' };
  const rowsByPhase: Record<number, number> = {};
  for (const seg of flight.stats.flightPhases) {
    rowsByPhase[seg.phase] = (rowsByPhase[seg.phase] ?? 0) + (seg.endTimeSec - seg.startTimeSec);
  }
  const phases = [1, 2, 3].filter((p) => rowsByPhase[p]);
  if (phases.length > 0) {
    items.push({ type: 'heading', text: 'מצבי טיסה' });
    items.push({ type: 'kv', rows: phases.map((p) => ({ label: phaseNames[p]!, value: fmtRows(rowsByPhase[p], s.rowCount) })) });
  }

  if (mapImage) items.push({ type: 'chart', title: 'מסלול טיסה', image: mapImage, height: 95 });

  // One graph per tile that opens one on screen, in the same order.
  const raw = flight.raw;
  const graphs: [string, NumericSeries, string][] = [
    ['גובה', raw.altitudeSeries[0]?.values ?? raw.altitude, 'ft'],
    ['מהירות קרקעית', raw.speedKmh, 'kt'],
    ['מתח מטוס', raw.batteryVoltage, 'V'],
  ];
  const charts = await Promise.all(graphs
    .filter(([, values]) => values.length > 0)
    .map(async ([name, values, unit]): Promise<ReportItem> => ({
      type: 'chart', title: `${name} (${unit})`, height: 55,
      image: await capture(rowChartOption([{ name, pairs: rowPairs(raw.timeSec, values) }], unit), 900, 300),
    })));
  return [...items, ...charts];
}

function eventLogItems(flight: SahronFlightBundle): ReportItem[] {
  const events = flight.stats.eventLog;
  if (events.length === 0) return [{ type: 'note', text: 'לא נרשמו אירועים בגיחה זו.' }];
  return [{
    type: 'table',
    columns: ['שורה', 'אירוע', 'אורך'],
    rows: events.map((e) => [
      fmtInt(e.timeSec),
      e.label,
      e.durationSec != null ? `${fmtInt(e.durationSec)} שורות` : '—',
    ]),
  }];
}

/** The personal dashboard's cards (already rebuilt by pdfExport.ts). */
function dashboardItems(cards: ReportDashboardCard[]): ReportItem[] {
  if (cards.length === 0) return [{ type: 'note', text: 'הדאשבורד האישי ריק.' }];
  const items: ReportItem[] = [];
  const kpis = cards.filter((c): c is Extract<ReportDashboardCard, { kind: 'kpi' }> => c.kind === 'kpi');
  if (kpis.length > 0) {
    items.push({ type: 'kv', rows: kpis.map((c) => ({ label: c.title, value: c.value, hint: c.subLabel })) });
  }
  for (const card of cards) {
    if (card.kind === 'graph' && card.image) items.push({ type: 'chart', title: card.title, image: card.image, height: 60 });
    else if (card.kind === 'table') {
      items.push({ type: 'heading', text: card.title });
      items.push({
        type: 'table', columns: card.columns, rows: card.rows,
        note: card.totalRows > card.rows.length ? `מדגם של ${card.rows.length} שורות מתוך ${fmtInt(card.totalRows)}` : undefined,
      });
    } else if (card.kind === 'missing') {
      items.push({ type: 'heading', text: card.title });
      items.push({ type: 'note', text: `העמודה אינה קיימת בגיחה זו: ${card.note}` });
    }
  }
  return items;
}

export async function buildSahronReportSections(
  flight: SahronFlightBundle,
  chapters: Set<string>,
  inputs: { mapImage?: string; dashboard: ReportDashboardCard[] },
  capture: CaptureChart,
): Promise<ReportSection[]> {
  const built = await Promise.all(SAHRON_REPORT_CHAPTERS
    .filter((ch) => chapters.has(ch.id))
    .map(async (ch): Promise<ReportSection> => {
      let items: ReportItem[];
      switch (ch.id) {
        case 'overview': items = await overviewItems(flight, inputs.mapImage, capture); break;
        case 'eventlog': items = eventLogItems(flight); break;
        case 'personaldashboard': items = dashboardItems(inputs.dashboard); break;
        default: items = await blocksToItems(flight, sahronTabBlocks(ch.id, flight), capture);
      }
      return { id: ch.id, title: ch.label, items };
    }));
  return built;
}
