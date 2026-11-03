import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { fetchBuildInfo } from '../flightdebrief/lib/api';
import { PlatformMappingPage } from '../flightdebrief/components/mapping/PlatformMappingPage';
import { DbConnectionInfoCard } from '../flightdebrief/components/mapping/DbConnectionInfoCard';
import { TowersCard } from './TowersCard';
import { SplashCard } from './SplashCard';
import { SupportLinkCard } from './SupportLinkCard';
import { SatcomPlatformsCard } from './SatcomPlatformsCard';
import { AccessCard } from './AccessCard';
import { AccessDashboardCard } from './AccessDashboardCard';
import { LocalAccountsCard } from './LocalAccountsCard';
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
 * One tab per panel, each using the full page width — the access grid and
 * the entry log are wide tables. Add a capability by adding an entry to TABS.
 */

type TabId = 'entries' | 'access' | 'accounts' | 'db' | 'mapping' | 'satcom' | 'towers' | 'splash' | 'support';

const TABS: { id: TabId; label: string; description: string }[] = [
  { id: 'entries', label: 'כניסות למערכת', description: 'כל ניסיון כניסה למודול — אושר או נדחה — עם כל פרטי ה-SSO, נשמר לצמיתות.' },
  { id: 'access', label: 'ניהול הרשאות', description: 'כל המודולים נעולים כברירת מחדל. כאן נקבע מי משתמש ומי מנהל בכל מודול ובכל פלטפורמה של תחקור טיסה, ומה שם התצוגה של כל אדם.' },
  { id: 'accounts', label: 'משתמשי סיסמה', description: 'חשבונות שם משתמש וסיסמה למי שה-SSO אינו מזהה. ההרשאות שלהם נקבעות בלשונית "ניהול הרשאות", כמו לכל אחד אחר.' },
  { id: 'db', label: 'מסד נתונים', description: 'פרטי ההתחברות מוגדרים ממשתני סביבה בלבד — לא ניתנים לעריכה מהדפדפן. כאן רק סטטוס והסבר איך לשנות.' },
  { id: 'mapping', label: 'חיבור נתונים', description: 'שיוך עמודות המקור לשדות שהמערכת קוראת, שמות תצוגה בעברית, וטווחי חריגה — בנפרד לכל פלטפורמה.' },
  { id: 'satcom', label: 'פלטפורמות לווין', description: 'כפתורי הפלטפורמה במסך הכניסה של "תקשורת לווין" — שינוי שם התצוגה, או הוספת פלטפורמה חדשה ובחירת פורמט הנתונים שלה.' },
  { id: 'towers', label: 'תחנות קרקע', description: 'רשימת מגדלי הקשר המוצגת במודול "תקשורת קרקעית" — מוגדרת פעם אחת ונשמרת בשרת.' },
  { id: 'splash', label: 'אנימציית פתיחה', description: 'אנימציית הלוגו שנפתחת עם האפליקציה. ההגדרה נשמרת בשרת וחלה על כל המשתמשים.' },
  { id: 'support', label: 'קישור לתמיכה', description: "הכתובת שאליה מפנה הקישור 'לתמיכה' בתחתית מסך הבחירה ובמסך הנעילה. נשמרת בשרת וחלה על כל המשתמשים." },
];
export function AdminPage({ onExit }: { onExit: () => void }) {
  const [build, setBuild] = useState('…');
  useEffect(() => { fetchBuildInfo().then(setBuild); }, []);

  // The gate. Courtesy only — every endpoint behind this screen enforces the
  // same rule server-side (app/lib/auth.py), so editing this check in a
  // browser buys nothing but a screen full of failing requests.
  const { loading, ssoConfigured, authenticated, canAdminister, identifier, name, signIn, signOut } = useAuth();

  const [tab, setTab] = useState<TabId>('entries');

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

      <main className="admin-main admin-main-wide">
        <div className="admin-head">
          <h1 className="admin-title">ניהול מערכת</h1>
          <p className="admin-build">גרסת בילד: <span dir="ltr">{build}</span></p>
        </div>

        <nav className="admin-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
              className={`admin-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>

        {tab === 'mapping' ? (
          // Has its own per-platform tabs and back button; back returns to the
          // default tab.
          <PlatformMappingPage onBack={() => setTab('entries')} />
        ) : (
          <section className="admin-panel" role="tabpanel">
            <p className="admin-section-desc admin-panel-desc">
              {TABS.find((t) => t.id === tab)?.description}
            </p>
            <div className="admin-section-body">
              <TabBody tab={tab} ssoConfigured={ssoConfigured} />
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function TabBody({ tab, ssoConfigured }: { tab: TabId; ssoConfigured: boolean }): ReactNode {
  switch (tab) {
    case 'entries': return <AccessDashboardCard />;
    case 'access':
      return ssoConfigured
        ? <AccessCard />
        : (
          <div className="db-card"><p className="db-hint" style={{ margin: 0 }}>
            חיבור SSO אינו מוגדר בפריסה זו, ולכן אין הרשאות לנהל. יש להגדיר את
            <span dir="ltr"> FLYTICS_OIDC_CLIENT_ID</span>,
            <span dir="ltr"> FLYTICS_OIDC_CLIENT_SECRET</span>,
            <span dir="ltr"> FLYTICS_OIDC_WELL_KNOWN</span> ו־
            <span dir="ltr">FLYTICS_OWNERS</span> ולהפעיל את השרת מחדש.
          </p></div>
        );
    case 'accounts': return <LocalAccountsCard />;
    case 'db': return <DbConnectionInfoCard />;
    case 'satcom': return <SatcomPlatformsCard />;
    case 'towers': return <TowersCard />;
    case 'splash': return <SplashCard />;
    case 'support': return <SupportLinkCard />;
    default: return null;
  }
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
