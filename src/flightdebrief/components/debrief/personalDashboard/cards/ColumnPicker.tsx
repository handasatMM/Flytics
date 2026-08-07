import { useMemo, useState } from 'react';
import type { FlightDebriefColumnEntry } from '../../../../lib/apiTypes';

type KindFilter = 'numeric' | 'any';

function filteredNames(
  columnsByName: Record<string, FlightDebriefColumnEntry>,
  search: string,
  kindFilter: KindFilter,
): string[] {
  const term = search.trim().toLowerCase();
  return Object.keys(columnsByName)
    .filter((name) => kindFilter === 'any' || columnsByName[name].kind === 'numeric')
    .filter((name) => !term || name.toLowerCase().includes(term))
    .sort((a, b) => a.localeCompare(b));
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
  columnsByName, value, onChange, kindFilter = 'any',
}: {
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  value: string;
  onChange: (col: string) => void;
  kindFilter?: KindFilter;
}) {
  const [search, setSearch] = useState('');
  const names = useMemo(() => filteredNames(columnsByName, search, kindFilter), [columnsByName, search, kindFilter]);
  return (
    <div className="dashboard-column-picker">
      <SearchBox search={search} onSearch={setSearch} />
      <div className="dashboard-column-picker-list">
        {names.map((name) => (
          <div
            key={name}
            role="button"
            className={`dashboard-column-picker-item ${value === name ? 'selected' : ''}`}
            onClick={() => onChange(name)}
          >
            {name}
          </div>
        ))}
        {names.length === 0 && <div className="dashboard-column-picker-empty">אין עמודות תואמות</div>}
      </div>
    </div>
  );
}

export function ColumnPickerMulti({
  columnsByName, values, onChange, kindFilter = 'any',
}: {
  columnsByName: Record<string, FlightDebriefColumnEntry>;
  values: string[];
  onChange: (cols: string[]) => void;
  kindFilter?: KindFilter;
}) {
  const [search, setSearch] = useState('');
  const names = useMemo(() => filteredNames(columnsByName, search, kindFilter), [columnsByName, search, kindFilter]);
  const toggle = (name: string) => {
    onChange(values.includes(name) ? values.filter((v) => v !== name) : [...values, name]);
  };
  return (
    <div className="dashboard-column-picker">
      <SearchBox search={search} onSearch={setSearch} />
      <div className="dashboard-column-picker-list">
        {names.map((name) => (
          <div
            key={name}
            role="button"
            className={`dashboard-column-picker-item ${values.includes(name) ? 'selected' : ''}`}
            onClick={() => toggle(name)}
          >
            <input type="checkbox" checked={values.includes(name)} readOnly />
            {name}
          </div>
        ))}
        {names.length === 0 && <div className="dashboard-column-picker-empty">אין עמודות תואמות</div>}
      </div>
    </div>
  );
}
