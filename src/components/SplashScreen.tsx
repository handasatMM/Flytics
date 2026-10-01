import { useCallback, useEffect, useRef, useState } from 'react';
import { LogoMark } from './LogoMark';

/** How long the mark's build-on runs before the hand-off starts. Matches the
 * last animation to finish in index.css (the plane: 0.95s delay + 0.58s). */
const INTRO_MS = 1550;

/** The flight from centre screen to the header's logo slot. */
const HANDOFF_MS = 620;

/** Selector for where the mark comes to rest. The landing header renders the
 * same LogoMark, so the two are identical artwork and the swap is invisible. */
const TARGET_SELECTOR = '.landing-header-logo';

type Props = {
  /** Fired once the splash is finished — played out, skipped, or failed. */
  onDone: () => void;
};

/**
 * The startup animation: the Flytics mark builds itself, then flies into the
 * header's logo slot while the app fades up around it.
 *
 * That hand-off is the whole point. A splash that plays and then cuts to an
 * unrelated screen reads as an advert you have to sit through; one whose logo
 * *becomes* the interface reads as the app assembling itself. It's also the
 * thing a video file structurally cannot do — you can't hand a rectangle of
 * pixels off to a live DOM element — which is why the mark had to be vector
 * before this screen could be any good.
 *
 * Timing is bounded, never open-ended: the intro is a fixed 1.55s of real
 * motion and everything after it is a transition, so the splash can't sit
 * there padding out the boot. Click, Escape or any key skips straight to the
 * hand-off.
 */
export function SplashScreen({ onDone }: Props) {
  const logoRef = useRef<HTMLDivElement | null>(null);
  const [leaving, setLeaving] = useState(false);
  // onDone must fire exactly once: the intro timer, the skip handlers and the
  // hand-off completion all race, and whichever lands first wins.
  const doneRef = useRef(false);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;

    const el = logoRef.current;
    const target = document.querySelector(TARGET_SELECTOR);

    // FLIP: measure where the mark is now and where its resting place is, then
    // animate the difference. Falls back to a plain fade when the target isn't
    // on screen — a module opened directly by hash has no landing header.
    if (el && target && typeof el.animate === 'function') {
      const from = el.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      if (from.width > 0 && to.width > 0) {
        const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
        const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
        const scale = to.width / from.width;
        el.animate(
          [
            { transform: 'translate(0,0) scale(1)' },
            { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.9 },
          ],
          { duration: HANDOFF_MS, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' },
        );
      }
    }

    // The ground fades while the mark flies, so the app is already visible
    // underneath by the time the mark lands on the header's slot.
    setLeaving(true);
    window.setTimeout(onDone, HANDOFF_MS);
  }, [onDone]);

  useEffect(() => {
    const timer = window.setTimeout(finish, INTRO_MS);
    const onKey = () => finish();
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [finish]);

  return (
    <div className={`splash${leaving ? ' leaving' : ''}`} onClick={finish} role="presentation">
      <div className="splash-logo" ref={logoRef}>
        <LogoMark animate />
      </div>
      <button type="button" className="splash-skip" onClick={finish}>דלג</button>
    </div>
  );
}
