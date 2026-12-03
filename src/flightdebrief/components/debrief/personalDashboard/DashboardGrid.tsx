import { useEffect, useRef, useState } from 'react';
import GridLayout from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import type { FlightDebriefColumnEntry, NumericSeries } from '../../../lib/apiTypes';
import type { XAxisMode } from '../../../lib/xAxisMode';
import type { DashboardCard, DashboardLayoutItem } from './dashboardTypes';
import { GRID_COLS } from './dashboardTypes';
import { CardConfigEditor } from './cards/CardConfigEditor';
import { GraphCard } from './cards/GraphCard';
import { TableCard } from './cards/TableCard';
import { KpiCard } from './cards/KpiCard';
import type { ColumnDisplayNames } from '../../../lib/columnDisplayNames';
import type { Codebook } from '../../../lib/columnCodebook';

const ROW_HEIGHT = 32;

function GearIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
      <circle cx="8" cy="8" r="2.3" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 1.5v1.4M8 13.1v1.4M14.5 8h-1.4M2.9 8H1.5M12.5 3.5l-1 1M4.5 11.5l-1 1M12.5 12.5l-1-1M4.5 4.5l-1-1"
        stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
      <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Two bars levelled to the same height — the point of relative mode. */
function RelativeIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 13V6M8 13V3M12 13V8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M2 14h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".5" />
    </svg>
  );
}

function CardBody({
  card, timeSec, columnsByName, displayNames, codebook, selectedTimeSec, rangeSec, onSelectTime, xMode, onRangeChange,
}: {
  card: DashboardCard;
  timeSec: NumericSeries;
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  codebook: Codebook;
  selectedTimeSec: number | null;
  rangeSec: readonly [number, number] | null;
  onSelectTime: (t: number) => void;
  xMode: XAxisMode;
  onRangeChange: (range: readonly [number, number] | null) => void;
}) {
  switch (card.type) {
    case 'graph':
      return (
        <GraphCard
          config={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames}
          codebook={codebook}
          selectedTimeSec={selectedTimeSec} rangeSec={rangeSec} onSelectTime={onSelectTime}
          xMode={xMode} onRangeChange={onRangeChange}
        />
      );
    case 'table':
      return (
        <TableCard
          config={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames}
          codebook={codebook}
          selectedTimeSec={selectedTimeSec} rangeSec={rangeSec} xMode={xMode}
        />
      );
    case 'kpi':
      return (
        <KpiCard
          config={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames}
          codebook={codebook}
          selectedTimeSec={selectedTimeSec} rangeSec={rangeSec}
        />
      );
  }
}

export function DashboardGrid({
  cards, layout, timeSec, columnsByName, displayNames, codebook,
  editingId, onToggleEdit, onCardChange, onRemoveCard, onLayoutChange, xMode,
  selectedTimeSec, rangeSec, onSelectTime, onRangeChange,
}: {
  cards: DashboardCard[];
  /** Whether samples are keyed by clock or by row position (xAxisMode.ts). */
  xMode: XAxisMode;
  layout: DashboardLayoutItem[];
  timeSec: NumericSeries;
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  /** Admin-defined raw-value -> label translations, by raw column name. */
  codebook: Codebook;
  editingId: string | null;
  onToggleEdit: (id: string) => void;
  onCardChange: (card: DashboardCard) => void;
  onRemoveCard: (id: string) => void;
  onLayoutChange: (layout: DashboardLayoutItem[]) => void;
  /** The dashboard-wide selected instant (from clicking a graph or the map),
   * and the setter every graph card's click reports into. */
  selectedTimeSec: number | null;
  /** The toolbar's time-range slider — null means the whole flight. */
  rangeSec: readonly [number, number] | null;
  onSelectTime: (t: number) => void;
  /** Moves that shared window — every graph card drives it. */
  onRangeChange: (range: readonly [number, number] | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div dir="ltr" className="dashboard-grid-container" ref={containerRef}>
      {cards.length === 0 && (
        <div className="dashboard-grid-empty-hint" dir="rtl">
          הדאשבורד ריק — לחצו על אחד הכפתורים למעלה כדי להוסיף גרף, טבלה או KPI
        </div>
      )}
      {width > 0 && (
        <GridLayout
          className="dashboard-grid"
          layout={layout}
          cols={GRID_COLS}
          rowHeight={ROW_HEIGHT}
          width={width}
          compactType="vertical"
          draggableHandle=".dashboard-card-drag-handle"
          onLayoutChange={(l) => onLayoutChange(l.map((it) => ({ i: it.i, x: it.x, y: it.y, w: it.w, h: it.h })))}
        >
          {cards.map((card) => (
            <div key={card.id} className={`dashboard-card${editingId === card.id ? ' editing' : ''}`}>
              <div className="dashboard-card-header">
                <span className="dashboard-card-title dashboard-card-drag-handle" dir="rtl">{card.title}</span>
                <span className="dashboard-card-header-actions">
                  {card.type === 'graph' && (
                    <button
                      type="button"
                      className={`dashboard-card-config-btn${card.relative ? ' active' : ''}`}
                      onClick={() => onCardChange({ ...card, relative: !card.relative })}
                      title={card.relative
                        ? 'הצג ערכים אמיתיים'
                        : 'הצג יחסית — כל סדרה מתוחה לטווח שלה, כדי שסדרות בסדרי גודל שונים ייראו יחד'}
                      aria-pressed={card.relative ?? false}
                    >
                      <RelativeIcon />
                    </button>
                  )}
                  <button type="button" className="dashboard-card-config-btn" onClick={() => onToggleEdit(card.id)} title="הגדרות"><GearIcon /></button>
                  <button type="button" className="dashboard-card-remove-btn" onClick={() => onRemoveCard(card.id)} title="הסר"><CloseIcon /></button>
                </span>
              </div>
              <div className="dashboard-card-body" dir="rtl">
                <CardBody
                  card={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames}
                  codebook={codebook} xMode={xMode}
                  selectedTimeSec={selectedTimeSec} rangeSec={rangeSec} onSelectTime={onSelectTime}
                  onRangeChange={onRangeChange}
                />
              </div>
              {editingId === card.id && (
                <div className="dashboard-card-config-popover" dir="rtl">
                  <CardConfigEditor card={card} columnsByName={columnsByName} displayNames={displayNames} onChange={onCardChange} />
                </div>
              )}
            </div>
          ))}
        </GridLayout>
      )}
    </div>
  );
}
