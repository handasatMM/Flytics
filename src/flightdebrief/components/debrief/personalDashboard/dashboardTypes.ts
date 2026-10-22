export type DashboardCardType = 'graph' | 'table' | 'kpi';

export type KpiAggregation = 'average' | 'min' | 'max' | 'last' | 'first' | 'sum' | 'count';

type DashboardCardBase = {
  id: string;
  type: DashboardCardType;
  title: string;
};

export type GraphCardConfig = DashboardCardBase & {
  type: 'graph';
  columns: string[];
  /** Plot each series rescaled to its own range instead of its real values,
   * so columns of wildly different magnitude stay comparable on one axis.
   * Optional: a preset saved before this existed simply reads as off. */
  relative?: boolean;
};
export type TableCardConfig = DashboardCardBase & { type: 'table'; columns: string[] };
/** `matchValue` is only used when `aggregation === 'count'` — the value to
 * count occurrences of within `column` (e.g. column="link1_loss_rpt",
 * matchValue="1" -> how many rows equal "1"). Ignored for every other
 * aggregation. */
export type KpiCardConfig = DashboardCardBase & { type: 'kpi'; column: string; aggregation: KpiAggregation; matchValue: string };

export type DashboardCard = GraphCardConfig | TableCardConfig | KpiCardConfig;

/** Matches react-grid-layout's own Layout item shape 1:1 — no translation
 * needed between grid state and persisted state. */
export type DashboardLayoutItem = { i: string; x: number; y: number; w: number; h: number };

export type DashboardPreset = {
  id: string;
  name: string;
  cards: DashboardCard[];
  layout: DashboardLayoutItem[];
  createdAt: number;
  updatedAt: number;
};

const DEFAULT_CARD_SIZE: Record<DashboardCardType, { w: number; h: number }> = {
  graph: { w: 6, h: 4 },
  table: { w: 6, h: 4 },
  // Three rows, not two: at two (~74px) the card header leaves too little
  // room under it, and the number's own label was clipped off the bottom.
  kpi: { w: 3, h: 3 },
};

const CARD_TYPE_LABELS: Record<DashboardCardType, string> = {
  graph: 'גרף',
  table: 'טבלה',
  kpi: 'KPI',
};

/** Grid column count — matches the `cols` prop passed to GridLayout. */
export const GRID_COLS = 12;

export function createDefaultCard(type: DashboardCardType): DashboardCard {
  const id = crypto.randomUUID();
  const title = CARD_TYPE_LABELS[type];
  switch (type) {
    case 'graph':
      return { id, type, title, columns: [] };
    case 'table':
      return { id, type, title, columns: [] };
    case 'kpi':
      return { id, type, title, column: '', aggregation: 'average', matchValue: '' };
  }
}

/** Finds the next free row for a new card of the given size, stacking
 * top-to-bottom in a single column of full-width rows — simple and avoids
 * overlap without needing to inspect existing cards' x-positions. */
export function nextLayoutItem(id: string, type: DashboardCardType, existing: DashboardLayoutItem[]): DashboardLayoutItem {
  const { w, h } = DEFAULT_CARD_SIZE[type];
  const y = existing.reduce((max, item) => Math.max(max, item.y + item.h), 0);
  return { i: id, x: 0, y, w, h };
}
