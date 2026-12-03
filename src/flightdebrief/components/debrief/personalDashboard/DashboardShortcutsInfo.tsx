import { useEffect, useRef, useState } from 'react';

/** The "i" next to the time slider: how the graphs and the map respond to the
 * mouse, since none of it is visible until someone tells you. */
export function DashboardShortcutsInfo() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="dashboard-info" ref={ref}>
      <button
        type="button"
        className={`dashboard-info-btn${open ? ' active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="קיצורים"
        aria-expanded={open}
      >
        i
      </button>
      {open && (
        <div className="dashboard-info-popover" dir="rtl" role="dialog">
          <div className="dashboard-info-title">קיצורים בגרפים</div>
          <ul>
            <li><b>גלגלת העכבר</b> – הגדלה/הקטנה של ציר ה-Y בגרף שמתחת לעכבר בלבד</li>
            <li><b>Shift + גלגלת</b> – הגדלה/הקטנה של ציר הזמן בכל הגרפים יחד</li>
            <li><b>גרירה ימינה/שמאלה</b> – הזזת ציר הזמן בכל הגרפים יחד (והמפה מתעדכנת)</li>
            <li><b>כפתורי + / −</b> – הגדלה/הקטנה של ציר הזמן בכל הגרפים</li>
            <li><b>כפתור ⤢</b> – איפוס ציר ה-Y של הגרף</li>
            <li><b>לחיצה על גרף</b> – סימון רגע בזמן בכל הגרפים ובמפה</li>
            <li><b>מעבר עם העכבר</b> – השעה והערכים באותה נקודה</li>
          </ul>
          <div className="dashboard-info-title">במפה</div>
          <ul>
            <li><b>סרגל 📏</b> – לחיצות על המפה מוסיפות נקודות; מוצג המרחק של כל קטע והסך הכול בק"מ. לחיצה כפולה או Esc מסיימים, ✕ מנקה</li>
          </ul>
        </div>
      )}
    </div>
  );
}
