import { useEffect, useState } from 'react';
import { DataConnectionCard } from './DataConnectionCard';
import { ColumnDisplayNamesCard } from './ColumnDisplayNamesCard';
import { fetchSavedProfileSample, profileFromDb } from '../../lib/api';
import type { ProfileCsvResponse } from '../../lib/apiTypes';

type Tab = 'mapping' | 'names';

const TABS: { id: Tab; label: string }[] = [
  { id: 'names', label: 'שמות בעברית' },
  { id: 'mapping', label: 'מיפוי עמודות' },
];

/**
 * Groups the two column-admin capabilities behind tabs, same `.dialog-tabs`
 * pattern already used in the debrief view. Both tabs share ONE column
 * sample, read from the database only ONCE (saved server-side — see
 * db/profile-sample) — loaded here on mount so both "שמות בעברית" and "מיפוי
 * עמודות" are immediately usable on a fresh page load without any DB round
 * trip; the fetch panel below is only for the FIRST read, or an explicit
 * refresh later if the source schema changes. "שמות בעברית" is the default
 * tab: it's the one an operator reaches for far more often than remapping
 * the wiring.
 */
export function ColumnConfigTabs() {
  const [tab, setTab] = useState<Tab>('names');
  const [profile, setProfile] = useState<ProfileCsvResponse | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(true);

  useEffect(() => {
    fetchSavedProfileSample()
      .then((p) => { if (p) setProfile(p); })
      .catch(() => {
        // No saved sample yet (or it failed to load) is a normal starting
        // state, not an error worth surfacing — the fetch panel below covers
        // getting one.
      })
      .finally(() => setLoadingSaved(false));
  }, []);

  return (
    <div>
      <DbFetchPanel profile={profile} loadingSaved={loadingSaved} onProfile={setProfile} />

      <div className="dialog-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-btn ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'mapping' ? <DataConnectionCard profile={profile} /> : <ColumnDisplayNamesCard profile={profile} />}
    </div>
  );
}

/**
 * Reads column NAMES from one real flight — a few rows only, just to see the
 * file's real headers, nothing is imported. Defaults to tail 216 / flight 17
 * (the operator's own standard sample), so the common case is a single
 * button press. The read result is saved server-side, so this only needs
 * pressing once — collapsed by default, same reasoning as every
 * AdminSection: shown only when actually needed, not dumped open on every
 * page load, and the badge on the (collapsed) header already shows whether a
 * sample is known without opening it.
 */
function DbFetchPanel({
  profile, loadingSaved, onProfile,
}: {
  profile: ProfileCsvResponse | null;
  loadingSaved: boolean;
  onProfile: (p: ProfileCsvResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tail, setTail] = useState('216');
  const [session, setSession] = useState('17');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFetch = async () => {
    setReading(true);
    setError(null);
    try {
      onProfile(await profileFromDb(tail.trim(), session.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  };

  return (
    <section className={`admin-subsection ${open ? 'open' : ''}`}>
      <button type="button" className="admin-subsection-head" onClick={() => setOpen((v) => !v)}>
        <span className="admin-section-chevron" aria-hidden="true" />
        <span className="admin-subsection-title">
          קריאת עמודות ממסד הנתונים
          {profile && <span className="admin-subsection-badge">{profile.headers.length} עמודות ידועות</span>}
        </span>
      </button>
      {open && (
        <div className="admin-subsection-body">
          {loadingSaved ? (
            <div className="dc-body-note">בודק אם יש עמודות שמורות…</div>
          ) : profile ? (
            <div className="db-ok">
              קיימות {profile.headers.length} עמודות ידועות מתוך "{profile.fileName}". קריאה חוזרת נחוצה
              רק אם סכימת המקור השתנתה.
            </div>
          ) : (
            <div className="dc-body-note">
              עדיין לא נקראו עמודות — זו קריאה חד-פעמית: התוצאה תישמר ותשמש גם בלשונית התרגום וגם
              בלשונית מיפוי העמודות, בלי לקרוא שוב ממסד הנתונים.
            </div>
          )}
          <div className="dc-db-sample-row">
            <input
              className="db-input" dir="ltr" placeholder="מספר זנב"
              value={tail} onChange={(e) => setTail(e.target.value)}
            />
            <input
              className="db-input" dir="ltr" placeholder="מספר גיחה"
              value={session} onChange={(e) => setSession(e.target.value)}
            />
            <button
              type="button" className="dc-btn dc-btn-primary"
              onClick={handleFetch}
              disabled={reading || !tail.trim() || !session.trim()}
            >
              {reading ? 'קורא עמודות…' : profile ? 'קרא מחדש' : 'קרא עמודות'}
            </button>
          </div>
          <div className="dc-hint">
            נקראות מעט שורות בלבד מגיחה אמיתית — רק כדי לזהות את שמות העמודות כפי שמסד הנתונים
            מחזיר אותם בפועל. שום דבר לא נטען.
          </div>
          {error && <div className="dc-error">{error}</div>}
        </div>
      )}
    </section>
  );
}
