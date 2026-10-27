import { useEffect, useState } from 'react';

type Props = {
  value: number;
  onChange: (v: number) => void;
  className?: string;
  min?: number;
  integer?: boolean;
  title?: string;
};

const NUMBER_RE = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/**
 * A number field that keeps what is being typed as text and only hands the
 * parent a number once the text is a complete one.
 *
 * A controlled `<input type="number">` fed `Number(e.target.value)` rewrites
 * the field on every keystroke: "0." snaps back to "0" (no decimals), "-"
 * becomes 0 (no negative thresholds) and an emptied field becomes 0 — so the
 * value in force silently differs from the one on screen. A comma is accepted
 * as the decimal separator, since that is what some keyboards produce.
 */
export function DraftNumberInput({ value, onChange, className, min, integer, title }: Props) {
  const [text, setText] = useState(String(value));

  // Follow outside changes (a reset, another control) without clobbering a
  // draft that already means the same number, e.g. "2.50" vs 2.5.
  useEffect(() => {
    setText((t) => (parse(t) === value ? t : String(value)));
  }, [value]);

  function parse(t: string): number | null {
    const s = t.trim().replace(',', '.');
    if (!NUMBER_RE.test(s)) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    if (integer && !Number.isInteger(n)) return null;
    if (min !== undefined && n < min) return null;
    return n;
  }

  const n = parse(text);
  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      dir="ltr"
      className={`${className ?? ''}${n === null ? ' invalid' : ''}`}
      title={n === null ? 'Enter a valid number' : title}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const v = parse(e.target.value);
        if (v !== null && v !== value) onChange(v);
      }}
      // An unfinished entry ("-", "", "1e") is dropped on leaving the field so
      // what is shown is always what is applied.
      onBlur={() => { if (parse(text) === null) setText(String(value)); }}
    />
  );
}
