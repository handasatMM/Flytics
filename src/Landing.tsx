export type LandingChoice = 'supernova' | 'satcom' | 'groundcom';

type Props = {
  onChoose: (choice: LandingChoice) => void;
};

const OPTIONS: { choice: LandingChoice; label: string }[] = [
  { choice: 'supernova', label: 'סופרנובה' },
  { choice: 'satcom', label: 'תקשורת לווין' },
  { choice: 'groundcom', label: 'תקשורת קרקעית' },
];

export default function Landing({ onChoose }: Props) {
  return (
    <div className="landing-root" dir="rtl">
      <div className="landing-brand">
        <img src="/top-logo.jpg" alt="" className="landing-logo" width={72} height={72} />
        <span className="landing-brand-name">Flytics</span>
      </div>
      <div className="landing-options">
        {OPTIONS.map((o) => (
          <button
            key={o.choice}
            type="button"
            className="landing-option"
            onClick={() => onChoose(o.choice)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
