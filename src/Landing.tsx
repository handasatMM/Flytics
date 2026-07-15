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
  { choice: 'supernova', label: 'סופרנובה', desc: 'טלמטריית מסופים לוויניים', icon: '🛰️' },
  { choice: 'satcom', label: 'תקשורת לווין', desc: 'טלמטריית טיסה וקשר לוויני', icon: '📡' },
  { choice: 'groundcom', label: 'תקשורת קרקעית', desc: 'קשר קרקעי', icon: '🗼', soon: true },
  { choice: 'flightdebrief', label: 'תחקור טיסה', desc: 'ניתוח וחקירת נתוני טיסה', icon: '🔍', soon: true },
];

export default function Landing({ onChoose }: Props) {
  return (
    <div className="landing-root" dir="rtl">
      <div className="landing-bg" aria-hidden="true">
        <div className="landing-rings" />
        <div className="landing-sweep" />
        <div className="landing-blip landing-blip-1" />
        <div className="landing-blip landing-blip-2" />
        <div className="landing-blip landing-blip-3" />
      </div>

      <div className="landing-content">
        <div className="landing-brand">
          <div className="landing-logo-wrap">
            <img src="/new-logo.png" alt="" className="landing-logo" />
          </div>
          <h1 className="landing-brand-name">Flytics</h1>
          <p className="landing-tagline">טלמטריית טיסה ותקשורת בזמן אמת</p>
        </div>

        <div className="landing-options">
          {OPTIONS.map((o, i) => (
            <button
              key={o.choice}
              type="button"
              className={`landing-option ${o.soon ? 'landing-option-soon' : ''}`}
              style={{ animationDelay: `${120 + i * 90}ms` }}
              onClick={() => onChoose(o.choice)}
            >
              <span className="landing-option-icon">{o.icon}</span>
              <span className="landing-option-text">
                <span className="landing-option-label">
                  {o.label}
                  {o.soon && <span className="landing-option-badge">בקרוב</span>}
                </span>
                <span className="landing-option-desc">{o.desc}</span>
              </span>
              <span className="landing-option-arrow">‹</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
