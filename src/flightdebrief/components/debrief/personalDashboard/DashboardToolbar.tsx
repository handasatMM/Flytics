import { useState } from 'react';
import type { DashboardCardType, DashboardPreset } from './dashboardTypes';
import { formatXValue, type XAxisMode } from '../../../lib/xAxisMode';
import { DashboardTimeRangeSlider } from './DashboardTimeRangeSlider';
import { DashboardShortcutsInfo } from './DashboardShortcutsInfo';

function GraphIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
      <path d="M1.5 14.5V1.5M1.5 14.5H14.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M2.5 11L6 7.5L8.5 9.5L13.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TableIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.5 6.5H14.5M6 2.5V13.5" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
      <path d="M11.3 2.3a1.6 1.6 0 0 1 2.4 2.4L5 13.4l-3 .6.6-3 8.7-8.7Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
      <path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M6.5 7.5v4M9.5 7.5v4M3.5 4.5l.7 8.4a1 1 0 0 0 1 .9h5.6a1 1 0 0 0 1-.9l.7-8.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ADD_BUTTONS: { type: DashboardCardType; label: string; icon?: () => JSX.Element }[] = [
  { type: 'graph', label: 'גרף', icon: GraphIcon },
  { type: 'table', label: 'טבלה', icon: TableIcon },
  { type: 'kpi', label: '+ KPI' },
];

export function DashboardToolbar({
  onAddCard, presets, activePresetId, dirty, onSelectPreset, onSave, onSaveAs, onRename, onDelete,
  selectedTimeSec, onClearSelectedTime, flightMinSec, flightMaxSec, rangeSec, onRangeChange,
  xMode = 'time',
}: {
  onAddCard: (type: DashboardCardType) => void;
  presets: DashboardPreset[];
  activePresetId: string | null;
  dirty: boolean;
  onSelectPreset: (id: string | null) => void;
  onSave: () => void;
  onSaveAs: (name: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  /** Set once a moment has been picked on a graph or the map — shown as a
   * clearable chip so the operator always has a visible way back to the
   * whole-flight view. */
  selectedTimeSec: number | null;
  onClearSelectedTime: () => void;
  /** The flight's own first/last timestamp — the range slider's fixed bounds. */
  flightMinSec: number;
  flightMaxSec: number;
  /** Clock or row position — see xAxisMode.ts. */
  xMode?: XAxisMode;
  /** null means "whole flight" (the slider's default, both handles at the ends). */
  rangeSec: readonly [number, number] | null;
  onRangeChange: (range: readonly [number, number] | null) => void;
}) {
  const [savingAsName, setSavingAsName] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState<string | null>(null);
  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;

  return (
    <div className="dashboard-toolbar">
      <div className="dashboard-toolbar-add">
        {ADD_BUTTONS.map((b) => (
          <button
            key={b.type}
            type="button"
            className={`dashboard-add-btn${b.icon ? ' icon-only' : ''}`}
            title={b.icon ? `הוסף ${b.label}` : undefined}
            onClick={() => onAddCard(b.type)}
          >
            {b.icon ? <b.icon /> : b.label}
          </button>
        ))}
      </div>

      {flightMaxSec > flightMinSec && (
        <DashboardTimeRangeSlider
          minSec={flightMinSec} maxSec={flightMaxSec} range={rangeSec} onChange={onRangeChange}
          xMode={xMode}
        />
      )}

      <DashboardShortcutsInfo />

      <div className="dashboard-preset-bar">
        <select
          className="dashboard-preset-select"
          value={activePresetId ?? ''}
          onChange={(e) => onSelectPreset(e.target.value || null)}
        >
          <option value="">טיוטה חדשה</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>{p.name}{dirty && p.id === activePresetId ? ' *' : ''}</option>
          ))}
        </select>

        <button type="button" className="dashboard-preset-btn" disabled={!activePreset || !dirty} onClick={onSave}>שמור</button>

        {savingAsName === null ? (
          <button type="button" className="dashboard-preset-btn" onClick={() => setSavingAsName('')}>שמור בשם...</button>
        ) : (
          <span className="dashboard-preset-name-input-row">
            <input
              type="text"
              className="dashboard-preset-name-input"
              value={savingAsName}
              onChange={(e) => setSavingAsName(e.target.value)}
              placeholder="שם הפריסט"
              autoFocus
            />
            <button
              type="button"
              className="dashboard-preset-btn"
              disabled={!savingAsName.trim() || presets.some((p) => p.name === savingAsName.trim())}
              onClick={() => { onSaveAs(savingAsName.trim()); setSavingAsName(null); }}
            >אישור</button>
            <button type="button" className="dashboard-preset-btn" onClick={() => setSavingAsName(null)}>ביטול</button>
          </span>
        )}

        {activePreset && renamingName === null && (
          <button type="button" className="dashboard-preset-icon-btn" title="שינוי שם" onClick={() => setRenamingName(activePreset.name)}><PencilIcon /></button>
        )}
        {activePreset && renamingName !== null && (
          <span className="dashboard-preset-name-input-row">
            <input
              type="text"
              className="dashboard-preset-name-input"
              value={renamingName}
              onChange={(e) => setRenamingName(e.target.value)}
              autoFocus
            />
            <button
              type="button"
              className="dashboard-preset-btn"
              disabled={!renamingName.trim()}
              onClick={() => { onRename(renamingName.trim()); setRenamingName(null); }}
            >אישור</button>
            <button type="button" className="dashboard-preset-btn" onClick={() => setRenamingName(null)}>ביטול</button>
          </span>
        )}

        {activePreset && (
          <button type="button" className="dashboard-preset-icon-btn" title="מחק" onClick={onDelete}><TrashIcon /></button>
        )}
      </div>

      {selectedTimeSec !== null && (
        <div className="dashboard-time-filter-chip">
          <span>מוצג רגע: {formatXValue(xMode, selectedTimeSec)}</span>
          <button type="button" onClick={onClearSelectedTime} title="נקה בחירת זמן — חזרה לתצוגת כל הגיחה">✕</button>
        </div>
      )}
    </div>
  );
}
