import { LogoMark } from './LogoMark';

/**
 * The app's loading indicator: the Flytics mark with its radar dish sweeping.
 *
 * It is the same artwork as everywhere else (LogoMark, with `sweep`), not a
 * separate drawing — so a change to the logo can never leave the loader behind
 * showing an older version of the brand.
 *
 * A rotating radar beam rather than a generic ring because it loops forever by
 * nature, which is exactly what an indeterminate wait needs, and because it is
 * this product's own iconography: the thing on screen while the app queries a
 * flight is a radar, looking.
 *
 * Announced as `role="status"`, so a screen reader is told the app is working
 * rather than being left with a silent decorative graphic.
 */
type Props = {
  /** Mark width in px. ~120+ for a full-screen wait, ~22-28 inline. */
  size?: number;
  /** Shown under the mark. Also becomes the accessible announcement. */
  label?: string;
  className?: string;
};

export function LogoLoader({ size = 120, label, className }: Props) {
  return (
    <div
      className={['logo-loader', className].filter(Boolean).join(' ')}
      role="status"
      aria-live="polite"
      aria-label={label ? undefined : 'טוען'}
    >
      <LogoMark sweep size={size} />
      {label && <span className="logo-loader-label">{label}</span>}
    </div>
  );
}

/**
 * Inline variant for a status line or a table cell — small enough to sit on a
 * text baseline, with the label beside the mark rather than under it.
 */
export function LogoLoaderInline({ size = 22, label, className }: Props) {
  return (
    <span
      className={['logo-loader-inline', className].filter(Boolean).join(' ')}
      role="status"
      aria-live="polite"
      aria-label={label ? undefined : 'טוען'}
    >
      <LogoMark sweep size={size} />
      {label && <span>{label}</span>}
    </span>
  );
}
