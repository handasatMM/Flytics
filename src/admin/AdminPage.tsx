import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { fetchBuildInfo } from '../flightdebrief/lib/api';
import { DataConnectionCard } from '../flightdebrief/components/mapping/DataConnectionCard';
import { DbConnectionCard } from '../flightdebrief/components/mapping/DbConnectionCard';
import { AnalyticsCard } from '../flightdebrief/components/mapping/AnalyticsCard';

/**
 * Operator settings, reached only by typing the route directly — nothing in
 * the product links or names it.
 *
 * Note that "unlisted" is not "protected": anyone who knows the path can open
 * it, because this is a client-side route with no auth behind it. Everything
 * placed here must be safe for any user of the app to reach. Real
 * access control belongs at the backend endpoints these panels call.
 *
 * Add a capability by dropping another `<AdminSection>` into the list below —
 * the shell handles layout, so a new panel is one block, not a new page.
 */
export function AdminPage({ onExit }: { onExit: () => void }) {
  const [build, setBuild] = useState('…');
  useEffect(() => { fetchBuildInfo().then(setBuild); }, []);

  return (
    <div className="admin-root" dir="rtl">
      <header className="admin-topbar">
        <button type="button" className="back-btn" onClick={onExit}>חזרה לאפליקציה</button>
        <div className="spacer" />
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={48} height={48} />
          <span className="brand-name">Flytics</span>
        </div>
      </header>

      <main className="admin-main">
        <div className="admin-head">
          <h1 className="admin-title">ניהול מערכת</h1>
          <p className="admin-subtitle">
            הגדרות תפעוליות. הדף אינו מקושר מתוך האפליקציה — הגישה אליו דרך הכתובת בלבד.
          </p>
          <p className="admin-build">גרסת בילד: <span dir="ltr">{build}</span></p>
        </div>

        <div className="admin-sections">
          <AdminSection
            title="חיבור למסד הנתונים"
            description="פרטי ההתחברות ושתי השאילתות. האפליקציה לא מכירה את סוג מסד הנתונים — היא מייבאת את המודול שתגדיר כאן ומריצה את ה-SQL שלך עם פרמטרים מקושרים."
          >
            <DbConnectionCard />
          </AdminSection>

          <AdminSection
            title="חיבור נתונים"
            description="שיוך העמודות בקובץ המקור לשדות שהמערכת קוראת. מוגדר פעם אחת ונשמר בשרת."
          >
            <DataConnectionCard />
          </AdminSection>

          <AdminSection
            title="מדידת שימוש"
            description="חיבור ל-Matomo. השרת מותקן בנפרד — כאן מזינים את כתובתו ואת מזהה האתר. כל עוד המדידה כבויה, האפליקציה לא פונה לשום מקום."
          >
            <AnalyticsCard />
          </AdminSection>
        </div>
      </main>
    </div>
  );
}

function AdminSection({
  title, description, children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <h2 className="admin-section-title">{title}</h2>
        {description && <p className="admin-section-desc">{description}</p>}
      </div>
      <div className="admin-section-body">{children}</div>
    </section>
  );
}
