import { useId } from 'react';

/**
 * Placeholder for an upcoming AI-assisted debrief feature — deliberately
 * unclickable (disabled) until that feature ships. Shown in the header of
 * every screen in the flight-debrief app (search screen and the debrief view
 * itself) so its presence is consistent throughout, not tucked into just one
 * place.
 */
export function AiExploreButton() {
  return (
    <button type="button" className="ai-explore-btn" disabled aria-disabled="true">
      <AiSparkleIcon />
      <span className="ai-explore-btn-text">
        <span className="ai-explore-btn-label">תחקור באמצעות AI</span>
        <span className="ai-explore-btn-soon">בקרוב</span>
      </span>
    </button>
  );
}

/** A generic four-point "AI sparkle" glyph — the same family of icon most AI
 * features use to signal themselves, drawn from scratch rather than any
 * specific product's logo. */
function AiSparkleIcon() {
  const gradientId = useId();
  return (
    <svg className="ai-explore-btn-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#60a5fa" />
          <stop offset="1" stopColor="#a78bfa" />
        </linearGradient>
      </defs>
      <path
        d="M12 2 L14.2 9.8 L22 12 L14.2 14.2 L12 22 L9.8 14.2 L2 12 L9.8 9.8 Z"
        fill={`url(#${gradientId})`}
      />
    </svg>
  );
}
