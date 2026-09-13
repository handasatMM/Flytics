import { useMemo, useState } from 'react';
import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';
import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';

type KindFilter = 'numeric' | 'any';

type PickerRow = { name: string; disabled: boolean };

/**
 * A boolean/text column (e.g. WOW, a link-loss flag) can't be charted or
 * summed — but previously it just vanished from the picker with a
 * `kindFilter==='numeric'` filter and no explanation, which read as "the
 * column I mapped is missing" rather than "this card type can't use it".
 * Kept in the list, disabled, with a reason, instead of silently excluded.
 */
function pickerRows(
  columnsByName: Record<string, FlightDebriefColumnEntry>,
  displayNames: ColumnDisplayNames,
  search: string,
  kindFilter: KindFilter,
): PickerRow[] {
  const term = search.trim().toLowerCase();
  return Object.keys(columnsByName)
    .filter((name) => !term
      || name.toLowerCase().includes(term)
      || displayName(displayNames, name).toLowerCase().includes(term))
    .sort((a, b) => displayName(displayNames, a).localeCompare(displayName(displayNames, b)))
    .map((name) => ({
      name,
      disabled: kindFilter === 'numeric' && columnsByName[name].kind !== 'numeric',
    }));
}

function SearchBox({ search, onSearch }: { search: string; onSearch: (v: string) => void }) {
  return (
    <input
      type="text"
      className="dashboard-column-picker-search"
      placeholder="חיפוש עמודה..."
      value={search}
      onChange={(e) => onSearch(e.target.value)}
    />
  );
}

export function ColumnPickerSingle({
  columnsByName, displayNames, value, onChange, kindFilter = 'any',
}: {
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  value: string;
  onChange: (col: string) => void;
  kindFilter?: KindFilter;
}) {
  const [search, setSearch] = useState('');
  const rows = useMemo(
    () => pickerRows(columnsByName, displayNames, search, kindFilter),
    [columnsByName, displayNames, search, kindFilter],
  );
  return (
    <div className="dashboard-column-picker">
      <SearchBox search={search} onSearch={setSearch} />
      <div className="dashboard-column-picker-list">
        {rows.map(({ name, disabled }) => (
          <div
            key={name}
            role="button"
            className={`dashboard-column-picker-item ${value === name ? 'selected' : ''} ${disabled ? 'disabled' : ''}`}
            title={disabled ? 'רק עמודות מספריות זמינות כאן' : undefined}
            onClick={() => { if (!disabled) onChange(name); }}
          >
            {displayName(displayNames, name)}
            {disabled && <span className="dashboard-column-picker-reason">רק עמודות מספריות</span>}
          </div>
        ))}
        {rows.length === 0 && <div className="dashboard-column-picker-empty">אין עמודות תואמות</div>}
      </div>
    </div>
  );
}

export function ColumnPickerMulti({
  columnsByName, displayNames, values, onChange, kindFilter = 'any',
}: {
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  displayNames: ColumnDisplayNames;
  values: string[];
  onChange: (cols: string[]) => void;
  kindFilter?: KindFilter;
}) {
  const [search, setSearch] = useState('');
  const rows = useMemo(
    () => pickerRows(columnsByName, displayNames, search, kindFilter),
    [columnsByName, displayNames, search, kindFilter],
  );
  const toggle = (name: string) => {
    onChange(values.includes(name) ? values.filter((v) => v !== name) : [...values, name]);
  };
  return (
    <div className="dashboard-column-picker">
      <SearchBox search={search} onSearch={setSearch} />
      <div className="dashboard-column-picker-list">
        {rows.map(({ name, disabled }) => (
          <div
            key={name}
            role="button"
            className={`dashboard-column-picker-item ${values.includes(name) ? 'selected' : ''} ${disabled ? 'disabled' : ''}`}
            title={disabled ? 'רק עמודות מספריות זמינות כאן' : undefined}
            onClick={() => { if (!disabled) toggle(name); }}
          >
            <input type="checkbox" checked={values.includes(name)} disabled={disabled} readOnly />
            {displayName(displayNames, name)}
            {disabled && <span className="dashboard-column-picker-reason">רק עמודות מספריות</span>}
          </div>
        ))}
        {rows.length === 0 && <div className="dashboard-column-picker-empty">אין עמודות תואמות</div>}
      </div>
    </div>
  );
}
