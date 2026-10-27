import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { fetchBuildInfo } from '../flightdebrief/lib/api';
import { PlatformMappingPage } from '../flightdebrief/components/mapping/PlatformMappingPage';
import { DbConnectionInfoCard } from '../flightdebrief/components/mapping/DbConnectionInfoCard';
import { ReportMapSourceCard } from '../flightdebrief/components/mapping/ReportMapSourceCard';
import { TowersCard } from './TowersCard';
import { SplashCard } from './SplashCard';
import { SupportLinkCard } from './SupportLinkCard';
import { SatcomPlatformsCard } from './SatcomPlatformsCard';
import { AccessCard } from './AccessCard';
import { AccessDashboardCard } from './AccessDashboardCard';
import { useAuth } from '../lib/auth';
import { LogoMark } from '../components/LogoMark';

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

  // The gate. Courtesy only — every endpoint behind this screen enforces the
  // same rule server-side (app/lib/auth.py), so editing this check in a
  // browser buys nothing but a screen full of failing requests.
  const { loading, ssoConfigured, authenticated, canAdminister, identifier, name, signIn, signOut } = useAuth();

  // "חיבור נתונים" (column mapping/names/thresholds) is a full-page takeover
  // rather than another inline accordion — it now has its own 4-tab, per-
  // platform UI (see PlatformMappingPage), too much to expand in place.
  const [mappingOpen, setMappingOpen] = useState(false);

  // The admin screen is closed to anyone who is not a signed-in owner, and
  // that includes the case where SSO is not configured at all: with no
  // identity provider nobody can be an owner, so nobody may be here. The
  // escape hatch is deliberately outside the app - FLYTICS_OWNERS in the
  // deployment - because an admin screen that can grant access to whoever
  // reaches it first is not an admin screen.
  if (!loading && !canAdminister) {
    return (
      <AdminGate
        onExit={onExit}
        ssoConfigured={ssoConfigured}
        authenticated={authenticated}
        onSignIn={() => signIn('/admin')}
      />
    );
  }

  return (
    <div className="admin-root" dir="rtl">
      <header className="admin-topbar">
        <button type="button" className="back-btn" onClick={onExit}>חזרה לאפליקציה</button>
        {ssoConfigured && authenticated && (
          <span className="admin-whoami" dir="ltr">
            {name || identifier} <button type="button" className="back-btn" onClick={() => void signOut()}>יציאה</button>
          </span>
        )}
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
                title="הרשאות גישה"
                description="כל המודולים נעולים כברירת מחדל. כאן נקבע מי משתמש ומי מנהל בכל מודול ובכל פלטפורמה של תחקור טיסה; הזיהוי לפי SSO."
              >
                {ssoConfigured
                  ? <AccessCard />
                  : <div className="db-card"><p className="db-hint" style={{ margin: 0 }}>
                      חיבור SSO אינו מוגדר בפריסה זו, ולכן אין הרשאות לנהל. יש להגדיר את
                      <span dir="ltr"> FLYTICS_OIDC_CLIENT_ID</span>,
                      <span dir="ltr"> FLYTICS_OIDC_CLIENT_SECRET</span>,
                      <span dir="ltr"> FLYTICS_OIDC_WELL_KNOWN</span> ו־
                      <span dir="ltr">FLYTICS_OWNERS</span> ולהפעיל את השרת מחדש.
                    </p></div>}
              </AdminSection>

              <AdminSection
                title="לוח כניסות SSO"
                description="כל ניסיון כניסה למודול — אושר או נדחה — עם כל פרטי ה-SSO, נשמר לצמיתות."
              >
                <AccessDashboardCard />
              </AdminSection>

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
                title="פלטפורמות תקשורת לווין"
                description='כפתורי הפלטפורמה במסך הכניסה של "תקשורת לווין" — שינוי שם התצוגה, או הוספת פלטפורמה חדשה ובחירת פורמט הנתונים שלה.'
              >
                <SatcomPlatformsCard />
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


/** Shown instead of the admin screen to anyone who may not use it.
 *
 * Deliberately distinguishes "you are not signed in" from "you are signed in
 * and still not allowed": the first is fixed by signing in, the second never
 * is, and offering a sign-in button to someone who is already signed in just
 * sends them round a loop that ends back here. */
function AdminGate({
  onExit, ssoConfigured, authenticated, onSignIn,
}: {
  onExit: () => void;
  ssoConfigured: boolean;
  authenticated: boolean;
  onSignIn: () => void;
}) {
  return (
    <div className="admin-root" dir="rtl">
      {/* No corner brand, and nothing else either. The screen says one thing;
          every extra paragraph, environment-variable list or button was
          competing with it. The way out stays in the top bar where it is on
          every other screen. */}
      <header className="admin-topbar">
        <button type="button" className="back-btn" onClick={onExit}>חזרה לאפליקציה</button>
        <div className="spacer" />
      </header>
      <main className="admin-main admin-gate">
        <LogoMark className="admin-gate-mark" sweep title="Flytics" />
        <div className="admin-gate-text">
          <h1 className="admin-gate-title">אוופס, נדמה שאין לכם גישה לעמוד הניהול</h1>
          {/* The one control that survives: with SSO configured and nobody
              signed in, this is the only way anyone ever signs in. Without it
              the screen is not minimal, it is a dead end. */}
          {ssoConfigured && !authenticated && (
            <div className="dc-actions admin-gate-actions">
              <button type="button" className="dc-btn dc-btn-primary" onClick={onSignIn}>התחברות</button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
