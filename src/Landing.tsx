import { useEffect, useState } from 'react';
import { LogoMark } from './components/LogoMark';
import { fetchBuildInfo, fetchSupportLink } from './flightdebrief/lib/api';

export type LandingChoice = 'supernova' | 'satcom' | 'groundcom' | 'flightdebrief';

type Props = {
  onChoose: (choice: LandingChoice) => void;
};

function IconBroadcast() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="17" r="1.4" fill="currentColor" stroke="none" />
      <path d="M12 14.3V9.2" />
      <path d="M8.8 8.8a4.5 4.5 0 0 1 6.4 0" />
      <path d="M6.2 6.2a8.2 8.2 0 0 1 11.6 0" />
      <path d="M3.6 3.6a12 12 0 0 1 16.8 0" />
    </svg>
  );
}

function IconMapPin() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-6.5-5.3-6.5-10.6A6.5 6.5 0 0 1 12 4a6.5 6.5 0 0 1 6.5 6.4C18.5 15.7 12 21 12 21z" />
      <circle cx="12" cy="10.4" r="2.2" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m20 20-4.3-4.3" />
    </svg>
  );
}

function IconTower() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v18" />
      <path d="M8 21h8" />
      <path d="M9.2 7.4a3 3 0 0 1 5.6 0" />
      <path d="M6.8 4.8a6.4 6.4 0 0 1 10.4 0" />
    </svg>
  );
}

const OPTIONS: {
  choice: LandingChoice;
  label: string;
  desc: string;
  icon: () => React.JSX.Element;
  soon?: boolean;
}[] = [
  { choice: 'supernova', label: 'סופרנובה', desc: 'טלמטריית מסופים לוויניים וניטור קישוריות בזמן אמת, עם ניתוח ניתוקים לפי כל פרמטר.', icon: IconBroadcast },
  { choice: 'satcom', label: 'תקשורת לווין', desc: 'מעקב אחר טיסה וקשר לוויני על מפה חיה, כולל תצוגת אנטנה, לוויין ופאנל ניתוח מלא.', icon: IconMapPin },
  { choice: 'flightdebrief', label: 'תחקור טיסה', desc: 'חיפוש גיחות עבר ותחקור מלא — נתוני טיסה, לוג אירועים, תקשורת, רכיבים, סוללה ודלק.', icon: IconSearch },
  { choice: 'groundcom', label: 'תקשורת קרקעית', desc: 'מעקב אחר טיסה וקשר לתחנות קרקע על מפה חיה, כולל תצוגת מגדל ואנטנה בתלת-ממד.', icon: IconTower },
];

export default function Landing({ onChoose }: Props) {
  // Read from the RUNNING BACKEND, not from the bundle. A version baked into
  // the frontend would be served from whatever nginx has cached and could
  // report a successful update that never happened; this value comes from the
  // pod itself, so it can only say the build that is actually answering.
  const [build, setBuild] = useState('…');
  const [supportLink, setSupportLink] = useState('');
  useEffect(() => { void fetchSupportLink().then(setSupportLink); }, []);
  useEffect(() => { fetchBuildInfo().then(setBuild); }, []);

  return (
    <div className="landing-root" dir="rtl">
      <div className="landing-grid-texture" aria-hidden="true" />
      <div className="landing-glow" aria-hidden="true" />

      <header className="landing-header">
        <div className="landing-header-brand">
          {/* The same component the splash animates, so the mark the intro
              flies into place is identical artwork, not a lookalike. */}
          <LogoMark className="landing-header-logo" />
          <span>Flytics</span>
        </div>
        <div className="landing-header-tag">
          {/* Logo last so RTL lays it out furthest left — hard against the
              corner. The emblem is framed without its baked-in lockup text
              (illegible at this size), so the caption carries the words. */}
          <span>מדור הנדסת מערכות מידע</span>
          <span className="landing-header-tag-logo" aria-hidden="true" />
        </div>
      </header>

      <section className="landing-hero">
        <div className="landing-text-col">
          <h1 className="landing-headline">
            נתוני טיסה, קשר לוויני ותחקור גיחות — במערכת אחת.
          </h1>

          <p className="landing-subtitle">
            Flytics מרכזת עבור מהנדסים וצוותי תפעול טלמטריית טיסה, ניטור קשר לוויני
            ותחקור גיחות מלא — עם כלי ניתוח נתונים מקצועיים לצד מעקב חי.
          </p>

        </div>

        <div className="landing-panel" aria-hidden="true">
          <div className="landing-panel-chrome">
            <span className="landing-panel-dot" />
            <span className="landing-panel-dot" />
            <span className="landing-panel-dot" />
            <span className="landing-panel-chrome-title">מפת טיסה בזמן אמת</span>
          </div>

          <div className="landing-panel-body">
            <svg className="landing-panel-route" viewBox="0 0 320 150" preserveAspectRatio="none">
              <line x1="0" y1="30" x2="320" y2="30" className="landing-panel-gridline" />
              <line x1="0" y1="75" x2="320" y2="75" className="landing-panel-gridline" />
              <line x1="0" y1="120" x2="320" y2="120" className="landing-panel-gridline" />
              <polyline points="22,124 64,100 96,80" fill="none" stroke="#2ecc71" strokeWidth="2.5" strokeLinecap="round" />
              <polyline points="96,80 148,64 190,56" fill="none" stroke="#f1c40f" strokeWidth="2.5" strokeLinecap="round" />
              <polyline points="190,56 240,40 298,22" fill="none" stroke="#3498db" strokeWidth="2.5" strokeLinecap="round" />
              <circle cx="22" cy="124" r="4" fill="#2ecc71" />
              <circle cx="298" cy="22" r="4" fill="#e74c3c" />
            </svg>
            <div className="landing-panel-legend">
              <span><span className="landing-panel-legend-dot" style={{ background: '#2ecc71' }} />המראה</span>
              <span><span className="landing-panel-legend-dot" style={{ background: '#f1c40f' }} />שיוט</span>
              <span><span className="landing-panel-legend-dot" style={{ background: '#3498db' }} />נחיתה</span>
            </div>
          </div>

          <div className="landing-panel-stats">
            <div className="landing-panel-stat">
              <span className="landing-panel-stat-label">זמינות קשר</span>
              <span className="landing-panel-stat-value good">98.2%</span>
            </div>
            <div className="landing-panel-stat">
              <span className="landing-panel-stat-label">טיסות פעילות</span>
              <span className="landing-panel-stat-value">12</span>
            </div>
            <div className="landing-panel-stat">
              <span className="landing-panel-stat-label">חסימות GPS השבוע</span>
              <span className="landing-panel-stat-value warn">2</span>
            </div>
          </div>
        </div>
      </section>

      <section className="landing-modules" id="landing-modules">
        <div className="landing-modules-grid">
          {OPTIONS.map((o) => (
            <button
              key={o.choice}
              type="button"
              className={`landing-module-card ${o.soon ? 'soon' : ''}`}
              onClick={() => onChoose(o.choice)}
            >
              <span className="landing-module-card-icon"><o.icon /></span>
              <span className="landing-module-card-label">
                {o.label}
                {o.soon && <span className="landing-module-card-badge">בקרוב</span>}
              </span>
              <span className="landing-module-card-desc">{o.desc}</span>
              <span className="landing-module-card-arrow">‹</span>
            </button>
          ))}
        </div>
      </section>

      <footer className="landing-footer">
        <span>Flytics</span>
        <span className="landing-footer-sep">·</span>
        <span className="landing-build" title="גרסת הבילד שרצה כעת בשרת">
          גרסה <span dir="ltr">{build}</span>
        </span>
        <span className="landing-footer-sep">·</span>
        {/* Always present, so the footer never looks like something is missing.
            It only becomes a real link once an operator has set an address on
            the admin page; until then it renders as muted text with no href,
            which is deliberate — a "support" link that goes nowhere is worse
            than one that plainly isn't wired up yet. */}
        {supportLink ? (
          <a
            className="landing-support-link"
            href={supportLink}
            target="_blank"
            rel="noopener noreferrer"
          >
            לתמיכה
          </a>
        ) : (
          <span className="landing-support-link is-unset" title="כתובת התמיכה נקבעת בעמוד הניהול">
            לתמיכה
          </span>
        )}
      </footer>
    </div>
  );
}
