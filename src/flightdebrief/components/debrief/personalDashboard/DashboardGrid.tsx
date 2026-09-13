import { useEffect, useRef, useState } from 'react';
import GridLayout from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import type { FlightDebriefColumnEntry } from '../../../lib/apiTypes';
import type { DashboardCard, DashboardLayoutItem } from './dashboardTypes';
import { GRID_COLS } from './dashboardTypes';
import { CardConfigEditor } from './cards/CardConfigEditor';
import { GraphCard } from './cards/GraphCard';
import { TableCard } from './cards/TableCard';
import { KpiCard } from './cards/KpiCard';
import type { ColumnDisplayNames } from '../../../lib/columnDisplayNames';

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

function CardBody({
  card, timeSec, columnsByName, displayNames,
}: {
  card: DashboardCard;
  timeSec: number[];
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
}) {
  switch (card.type) {
    case 'graph': return <GraphCard config={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames} />;
    case 'table': return <TableCard config={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames} />;
    case 'kpi': return <KpiCard config={card} columnsByName={columnsByName} displayNames={displayNames} />;
  }
}

export function DashboardGrid({
  cards, layout, timeSec, columnsByName, displayNames, editingId, onToggleEdit, onCardChange, onRemoveCard, onLayoutChange,
}: {
  cards: DashboardCard[];
  layout: DashboardLayoutItem[];
  timeSec: number[];
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  editingId: string | null;
  onToggleEdit: (id: string) => void;
  onCardChange: (card: DashboardCard) => void;
  onRemoveCard: (id: string) => void;
  onLayoutChange: (layout: DashboardLayoutItem[]) => void;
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
                  <button type="button" className="dashboard-card-config-btn" onClick={() => onToggleEdit(card.id)} title="הגדרות"><GearIcon /></button>
                  <button type="button" className="dashboard-card-remove-btn" onClick={() => onRemoveCard(card.id)} title="הסר"><CloseIcon /></button>
                </span>
              </div>
              <div className="dashboard-card-body" dir="rtl">
                <CardBody card={card} timeSec={timeSec} columnsByName={columnsByName} displayNames={displayNames} />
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
