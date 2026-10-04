import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { fetchBuildInfo } from '../flightdebrief/lib/api';
import { PlatformMappingPage } from '../flightdebrief/components/mapping/PlatformMappingPage';
import { DbConnectionInfoCard } from '../flightdebrief/components/mapping/DbConnectionInfoCard';
import { ReportMapSourceCard } from '../flightdebrief/components/mapping/ReportMapSourceCard';
import { TowersCard } from './TowersCard';
import { SplashCard } from './SplashCard';
import { SupportLinkCard } from './SupportLinkCard';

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

  // "חיבור נתונים" (column mapping/names/thresholds) is a full-page takeover
  // rather than another inline accordion — it now has its own 4-tab, per-
  // platform UI (see PlatformMappingPage), too much to expand in place.
  const [mappingOpen, setMappingOpen] = useState(false);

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
        {mappingOpen ? (
          <PlatformMappingPage onBack={() => setMappingOpen(false)} />
        ) : (
          <>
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
                description="פרטי ההתחברות מוגדרים ממשתני סביבה בלבד — לא ניתנים לעריכה מהדפדפן. כאן רק סטטוס והסבר איך לשנות."
              >
                <DbConnectionInfoCard />
              </AdminSection>

              <section className="admin-section">
                <button type="button" className="admin-section-head" onClick={() => setMappingOpen(true)}>
                  <span className="admin-section-chevron" aria-hidden="true" />
                  <span className="admin-section-headtext">
                    <h2 className="admin-section-title">חיבור נתונים</h2>
                    <p className="admin-section-desc">
                      שיוך עמודות המקור לשדות שהמערכת קוראת, שמות תצוגה בעברית, וטווחי חריגה —
                      בנפרד לכל פלטפורמה. נפתח כעמוד נפרד.
                    </p>
                  </span>
                </button>
              </section>

              <AdminSection
                title="מפת רקע לדוח PDF"
                description="קובע איזו מפה מודפסת בדוח הגיחה, ללא קשר למפה שמוצגת כרגע על המסך."
              >
                <ReportMapSourceCard />
              </AdminSection>

              <AdminSection
                title="תחנות קרקע (מגדלים)"
                description='רשימת מגדלי הקשר המוצגת במודול "תקשורת קרקעית" — מוגדרת פעם אחת ונשמרת בשרת.'
              >
                <TowersCard />
              </AdminSection>

              <AdminSection
                title="אנימציית פתיחה"
                description="אנימציית הלוגו שנפתחת עם האפליקציה. ההגדרה נשמרת בשרת וחלה על כל המשתמשים."
              >
                <SplashCard />
              </AdminSection>

              <AdminSection
                title="קישור לתמיכה"
                description="הכתובת שאליה מפנה הקישור 'לתמיכה' בתחתית מסך הבחירה. נשמרת בשרת וחלה על כל המשתמשים."
              >
                <SupportLinkCard />
              </AdminSection>
            </div>
          </>
        )}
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
  // Collapsed by default — this screen used to dump every panel's full text
  // on load; now a visitor sees only the section titles until they open the
  // one they came for.
  const [open, setOpen] = useState(false);
  return (
    <section className={`admin-section ${open ? 'open' : ''}`}>
      <button type="button" className="admin-section-head" onClick={() => setOpen((v) => !v)}>
        <span className="admin-section-chevron" aria-hidden="true" />
        <span className="admin-section-headtext">
          <h2 className="admin-section-title">{title}</h2>
          {description && <p className="admin-section-desc">{description}</p>}
        </span>
      </button>
      {open && <div className="admin-section-body">{children}</div>}
    </section>
  );
}
