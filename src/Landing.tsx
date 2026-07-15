export type LandingChoice = 'supernova' | 'satcom' | 'groundcom' | 'flightdebrief';

type Props = {
  onChoose: (choice: LandingChoice) => void;
};

const OPTIONS: {
  choice: LandingChoice;
  label: string;
  desc: string;
  icon: string;
  soon?: boolean;
}[] = [
  { choice: 'supernova', label: 'סופרנובה', desc: 'טלמטריית מסופים לוויניים וניטור קישוריות בזמן אמת, עם ניתוח ניתוקים לפי כל פרמטר.', icon: '🛰️' },
  { choice: 'satcom', label: 'תקשורת לווין', desc: 'מעקב אחר טיסה וקשר לוויני על מפה חיה, כולל תצוגת אנטנה, לוויין ופאנל ניתוח מלא.', icon: '📡' },
  { choice: 'flightdebrief', label: 'תחקור טיסה', desc: 'חיפוש גיחות עבר ותחקור מלא — נתוני טיסה, לוג אירועים, תקשורת, רכיבים, סוללה ודלק.', icon: '🔍' },
  { choice: 'groundcom', label: 'תקשורת קרקעית', desc: 'ניטור קשר תחנת קרקע וכיסוי תדרים. בפיתוח, יושק בקרוב.', icon: '🗼', soon: true },
];

export default function Landing({ onChoose }: Props) {
  return (
    <div className="landing-root" dir="rtl">
      <div className="landing-glow landing-glow-blue" aria-hidden="true" />
      <div className="landing-glow landing-glow-warm" aria-hidden="true" />

      <section className="landing-hero">
        <div className="landing-text-col">
          <div className="landing-badge">
            <img src="/new-logo.png" alt="" className="landing-badge-logo" />
            <span>Flytics</span>
          </div>

          <h1 className="landing-headline">
            <span>לטוס חכם יותר.</span>
            <span>לנתח כמו מהנדסים.</span>
            <span>להחליט על סמך נתונים.</span>
          </h1>

          <p className="landing-subtitle">
            Flytics נבנתה עבור מהנדסים ואנשי תפעול — עם כלי ניתוח סטטיסטי מתקדמים
            לצד טלמטריית טיסה, קשר לוויני ותחקור גיחות, הכול במקום אחד.
          </p>

          <div className="landing-cta-row">
            <button type="button" className="landing-cta landing-cta-primary" onClick={() => onChoose('supernova')}>
              נסו את סופרנובה
            </button>
            <button type="button" className="landing-cta landing-cta-secondary" onClick={() => onChoose('satcom')}>
              תקשורת לווין
            </button>
          </div>
        </div>

        <div className="landing-mockup" aria-hidden="true">
          <div className="landing-mockup-card landing-mockup-main">
            <span className="landing-mockup-main-title">מפת טיסה בזמן אמת</span>
            <div className="landing-mockup-legend">
              <span><span className="landing-mockup-legend-dot" style={{ background: '#2ecc71' }} />המראה</span>
              <span><span className="landing-mockup-legend-dot" style={{ background: '#f1c40f' }} />שיוט</span>
              <span><span className="landing-mockup-legend-dot" style={{ background: '#3498db' }} />נחיתה</span>
            </div>
            <svg className="landing-mockup-route" viewBox="0 0 200 110" preserveAspectRatio="none">
              <polyline points="14,90 40,74 60,58" fill="none" stroke="#2ecc71" strokeWidth="3" strokeLinecap="round" strokeDasharray="0.5 7" />
              <polyline points="60,58 90,46 118,40" fill="none" stroke="#f1c40f" strokeWidth="3" strokeLinecap="round" strokeDasharray="0.5 7" />
              <polyline points="118,40 150,28 186,16" fill="none" stroke="#3498db" strokeWidth="3" strokeLinecap="round" strokeDasharray="0.5 7" />
              <circle cx="14" cy="90" r="4" fill="#2ecc71" />
              <circle cx="186" cy="16" r="4" fill="#e74c3c" />
            </svg>
          </div>

          <div className="landing-mockup-card landing-mockup-stat1">
            <div className="landing-mockup-stat-label">זמינות קשר</div>
            <div className="landing-mockup-stat-value good">98.2%</div>
          </div>

          <div className="landing-mockup-card landing-mockup-stat2">
            <div className="landing-mockup-stat-label">טיסות פעילות</div>
            <div className="landing-mockup-stat-value">12</div>
            <svg className="landing-mockup-sparkline" viewBox="0 0 120 32" preserveAspectRatio="none">
              <polyline
                points="0,26 15,22 30,24 45,14 60,18 75,8 90,12 105,4 120,7"
                fill="none" stroke="#3498db" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="landing-mockup-card landing-mockup-stat3">
            <div className="landing-mockup-stat-label">חסימות GPS השבוע</div>
            <div className="landing-mockup-stat-value">2</div>
          </div>
        </div>
      </section>

      <section className="landing-modules">
        <div className="landing-modules-grid">
          {OPTIONS.map((o) => (
            <button
              key={o.choice}
              type="button"
              className={`landing-module-card ${o.soon ? 'soon' : ''}`}
              onClick={() => onChoose(o.choice)}
            >
              <span className="landing-module-card-icon">{o.icon}</span>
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
    </div>
  );
}
