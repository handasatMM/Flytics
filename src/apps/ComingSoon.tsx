type Props = {
  title: string;
  onBack: () => void;
};

/** Placeholder for a landing-page option that doesn't have its own app yet. */
export default function ComingSoon({ title, onBack }: Props) {
  return (
    <div className="coming-soon" dir="rtl">
      <div className="coming-soon-card">
        <h1>{title}</h1>
        <p>המסך הזה עדיין לא נבנה — בקרוב.</p>
        <button type="button" className="coming-soon-back" onClick={onBack}>
          חזרה למסך הבחירה
        </button>
      </div>
    </div>
  );
}
