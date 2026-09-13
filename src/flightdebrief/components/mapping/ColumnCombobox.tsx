import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProfiledColumn } from '../../lib/apiTypes';
import { displayName, type ColumnDisplayNames } from '../../lib/columnDisplayNames';

type Props = {
  columns: ProfiledColumn[];
  /** Currently wired column name, or '' for unmapped. */
  value: string;
  onChange: (column: string) => void;
  /** column name -> label of the role already using it, for the in-use hint. */
  usedByLabel: (column: string) => string | null;
  /** Admin-configured Hebrew names (see the "שמות בעברית" tab) — shown
   * instead of the raw column name wherever set. The saved `value`/`onChange`
   * always stay the raw name; only what's displayed changes. */
  displayNames?: ColumnDisplayNames;
  disabled?: boolean;
};

/**
 * Searchable single-column picker.
 *
 * Replaces a native `<select>`, which is unusable against a real source: with
 * ~170 columns the list is a long unfiltered scroll, and a native select can
 * only be searched by typing a prefix — no help at all when you remember a
 * column as "wow" or "fuel" but it is named `weight on weels`. Here any
 * substring matches, so partial recall is enough to find the column.
 *
 * Matching is on the column name and its sample values, because sometimes the
 * value is what you recognise ("which column has TRUE/FALSE?") rather than the
 * name.
 */
export function ColumnCombobox({ columns, value, onChange, usedByLabel, displayNames = {}, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return columns;
    return columns.filter((c) =>
      c.name.toLowerCase().includes(term)
      || displayName(displayNames, c.name).toLowerCase().includes(term)
      || c.examples.some((e) => e.toLowerCase().includes(term)));
  }, [columns, query, displayNames]);

  // Close when focus or a click lands outside — without this the list stays
  // open behind the next row the user clicks into.
  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  // Keeps the keyboard-highlighted row in view as it moves past the fold.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>('.cmb-option.active');
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const openList = () => {
    if (disabled) return;
    setQuery('');
    setOpen(true);
    // Focus after paint so the input exists to receive it.
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const choose = (column: string) => {
    onChange(column);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, matches.length - 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const hit = matches[activeIndex];
      if (hit) choose(hit.name);
    }
  };

  if (!open) {
    return (
      <div className="cmb" ref={rootRef}>
        <button
          type="button"
          className={`cmb-trigger ${value ? 'has-value' : ''}`}
          onClick={openList}
          disabled={disabled}
        >
          <span className="cmb-trigger-text" dir={value && displayNames[value] ? 'rtl' : 'ltr'}>
            {value ? displayName(displayNames, value) : '— לא משויך —'}
          </span>
          <span className="cmb-caret" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="cmb open" ref={rootRef}>
      <input
        ref={inputRef}
        className="cmb-search"
        dir="ltr"
        placeholder="חפש עמודה או ערך…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="cmb-list" ref={listRef}>
        <div
          className={`cmb-option cmb-clear ${activeIndex === -1 ? 'active' : ''}`}
          role="button"
          onClick={() => choose('')}
        >
          — לא משויך —
        </div>
        {matches.map((c, i) => {
          const takenBy = usedByLabel(c.name);
          return (
            <div
              key={c.name}
              className={`cmb-option ${i === activeIndex ? 'active' : ''} ${c.name === value ? 'selected' : ''}`}
              role="button"
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => choose(c.name)}
            >
              <span className="cmb-option-name" dir={displayNames[c.name] ? 'rtl' : 'ltr'}>
                {displayName(displayNames, c.name)}
              </span>
              <span className="cmb-option-meta">
                {c.examples[0] ? <span className="cmb-option-sample" dir="ltr">{c.examples[0]}</span> : null}
                {takenBy && <span className="cmb-option-used">{takenBy}</span>}
              </span>
            </div>
          );
        })}
        {matches.length === 0 && <div className="cmb-empty">אין עמודות תואמות</div>}
      </div>
    </div>
  );
}
