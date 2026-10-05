import { useCanOpenDictionaries } from '../../lib/auth';

/**
 * Opens the dictionaries. Sits immediately to the right of the Flytics mark in
 * the Flight Debrief header — on the search screen and inside an open flight
 * both, so it is in the same place whatever you are doing.
 *
 * Renders nothing at all for anyone without dictionary access, rather than
 * appearing disabled: a control that exists only to refuse you is noise, and
 * for most people this capability does not exist. The server enforces the same
 * rule on every save regardless of what the browser decided to draw.
 */
export function DictionaryButton({ onOpen }: { onOpen: () => void }) {
  const canOpen = useCanOpenDictionaries();
  if (!canOpen) return null;

  return (
    <button
      type="button"
      className="back-btn dictionary-btn"
      onClick={onOpen}
      title="מילונים — תרגום שמות וערכי עמודות"
      aria-label="מילונים"
    >
      {/* A gear, drawn rather than imported: the app ships no icon set, and one
          inline path is cheaper than a dependency for a single glyph. */}
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        />
        <path
          d="M19.4 13a7.7 7.7 0 0 0 0-2l2-1.5-2-3.4-2.3 1a7.7 7.7 0 0 0-1.7-1l-.4-2.5h-4l-.4 2.5a7.7 7.7 0 0 0-1.7 1l-2.3-1-2 3.4L6.6 11a7.7 7.7 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a7.7 7.7 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.7 7.7 0 0 0 1.7-1l2.3 1 2-3.4-2-1.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
      <span>מילונים</span>
    </button>
  );
}
