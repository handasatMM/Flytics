import { useEffect, useState } from 'react';
import { DataConnectionCard } from './DataConnectionCard';
import { ColumnDisplayNamesCard } from './ColumnDisplayNamesCard';
import { CodebookCard } from './CodebookCard';
import { fetchSavedProfileSample, profileCsv, profileFromDb } from '../../lib/api';
import {
  compactSampleCsv, profileSahronCsvLocally, withSahronRoles,
} from '../../../sahron/lib/adminProfile';
import { LogoLoaderInline } from '../../../components/LogoLoader';
import type { ProfileCsvResponse } from '../../lib/apiTypes';
import type { PlatformType } from '../../lib/types';

type Tab = 'mapping' | 'names' | 'codebook';

const TABS: { id: Tab; label: string }[] = [
  { id: 'names', label: 'תרגום שמות עמודות' },
  { id: 'mapping', label: 'מיפוי עמודות' },
  { id: 'codebook', label: 'מילון' },
];

type Props = {
  platform: PlatformType;
  /** Where this platform's column sample comes from — rotary/fixedWing/jet
   * read it from the database; sahron has no DB connection, so its sample
   * comes from an uploaded CSV instead. Picks between DbFetchPanel and
   * CsvFetchPanel below; everything past that point (the mapping/names tabs
   * themselves) is identical regardless of source. */
  source: 'db' | 'csv';
  /** Which tabs to show. The dictionaries page passes the two dictionary tabs
   * only; the admin screen passes nothing and gets all three. */
  tabs?: Tab[];
  /** Whether to offer re-reading the source schema. Off for the dictionaries
   * page: re-profiling calls owner-only endpoints, so showing the panel to a
   * base administrator would be offering a button that 403s. They work from
   * the saved sample, which is exactly what translating columns needs. */
  allowRefetch?: boolean;
};

/**
 * Groups the two column-admin capabilities behind tabs, same `.dialog-tabs`
 * pattern already used in the debrief view. Both tabs share ONE column
 * sample per platform, read only ONCE (saved server-side — see
 * db/profile-sample or, for sahron, the CSV profile endpoint) — loaded here
 * on mount so both "שמות בעברית" and "מיפוי עמודות" are immediately usable on
 * a fresh page load without any re-fetch; the fetch panel below is only for
 * the FIRST read, or an explicit refresh later if the source schema changes.
 * "שמות בעברית" is the default tab: it's the one an operator reaches for far
 * more often than remapping the wiring.
 */
export function ColumnConfigTabs({ platform, source, tabs, allowRefetch = true }: Props) {
  const shown = TABS.filter((t) => !tabs || tabs.includes(t.id));
  const [tab, setTab] = useState<Tab>(shown[0]?.id ?? 'names');
  const [profile, setProfile] = useState<ProfileCsvResponse | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(true);

  useEffect(() => {
    setLoadingSaved(true);
    setProfile(null);
    fetchSavedProfileSample(platform)
      // A stored sample carries whatever roles the server worked it out
      // with, which is always שובל's registry. סהרון's screens have to show
      // סהרון's roles, so the proposals are re-derived on the way in.
      .then((p) => setProfile(p && platform === 'sahron' ? withSahronRoles(p) : p))
      .catch(() => {
        // No saved sample yet (or it failed to load) is a normal starting
        // state, not an error worth surfacing — the fetch panel below covers
        // getting one.
      })
      .finally(() => setLoadingSaved(false));
  }, [platform]);

  return (
    <div>
      {allowRefetch && (source === 'db' ? (
        <DbFetchPanel platform={platform} profile={profile} loadingSaved={loadingSaved} onProfile={setProfile} />
      ) : (
        <CsvFetchPanel platform={platform} profile={profile} loadingSaved={loadingSaved} onProfile={setProfile} />
      ))}

      <div className="dialog-tabs">
        {shown.map((t) => (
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
      {tab === 'mapping' && <DataConnectionCard platform={platform} profile={profile} />}
      {tab === 'names' && <ColumnDisplayNamesCard platform={platform} profile={profile} />}
      {tab === 'codebook' && <CodebookCard platform={platform} profile={profile} />}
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
  platform, profile, loadingSaved, onProfile,
}: {
  platform: PlatformType;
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
      onProfile(await profileFromDb(tail.trim(), session.trim(), platform));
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
            <div className="dc-body-note"><LogoLoaderInline label="בודק אם יש עמודות שמורות…" /></div>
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

/**
 * Same shape and UX as DbFetchPanel above, for a platform with no database
 * connection (סהרון): the sample comes from a CSV file's headers instead of
 * a live tail+session query. Revives the previously-dead
 * POST /api/flightdebrief/profile path (see mapping_route.py's profile_upload)
 * — the file itself is never imported as a flight, only its column names and
 * a small sample of values are read.
 */
function CsvFetchPanel({
  platform, profile, loadingSaved, onProfile,
}: {
  platform: PlatformType;
  profile: ProfileCsvResponse | null;
  loadingSaved: boolean;
  onProfile: (p: ProfileCsvResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFetch = async () => {
    if (!file) return;
    setReading(true);
    setError(null);
    try {
      if (platform === 'sahron') {
        // Read in the browser, against סהרון's own registry. Only the head of
        // the file is touched, so picking a 100 MB export costs no upload.
        const local = await profileSahronCsvLocally(file);
        onProfile(local);
        // Persisted separately, and only as a header row plus the sampled
        // values, so revisiting this tab — and the dictionaries page, which
        // never offers a re-read — finds the columns already known. Failing
        // to save is not worth blocking on: the screen in front of the
        // operator is already correct.
        void profileCsv(compactSampleCsv(local), 'auto', platform).catch(() => {});
      } else {
        onProfile(await profileCsv(file, 'auto', platform));
      }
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
          קריאת עמודות מקובץ CSV לדוגמה
          {profile && <span className="admin-subsection-badge">{profile.headers.length} עמודות ידועות</span>}
        </span>
      </button>
      {open && (
        <div className="admin-subsection-body">
          {loadingSaved ? (
            <div className="dc-body-note"><LogoLoaderInline label="בודק אם יש עמודות שמורות…" /></div>
          ) : profile ? (
            <div className="db-ok">
              קיימות {profile.headers.length} עמודות ידועות מתוך "{profile.fileName}". העלאה חוזרת נחוצה
              רק אם סכימת המקור השתנתה.
            </div>
          ) : (
            <div className="dc-body-note">
              עדיין לא נקראו עמודות — זו פעולה חד-פעמית: העלה קובץ CSV לדוגמה (הקובץ לא ייטען כגיחה,
              רק שמות עמודותיו יילקחו) והתוצאה תישמר ותשמש גם בלשונית התרגום וגם בלשונית מיפוי
              העמודות, בלי להעלות שוב.
            </div>
          )}
          <div className="dc-db-sample-row">
            <input
              type="file" accept=".csv,.xlsx,.xls,.xlsm,text/csv" className="db-input" dir="ltr"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button" className="dc-btn dc-btn-primary"
              onClick={handleFetch}
              disabled={reading || !file}
            >
              {reading ? 'קורא עמודות…' : profile ? 'קרא מחדש' : 'קרא עמודות'}
            </button>
          </div>
          <div className="dc-hint">
            הקובץ משמש רק לזיהוי שמות העמודות כפי שמופיעים בו בפועל — שום דבר לא נטען כגיחה.
          </div>
          {error && <div className="dc-error">{error}</div>}
        </div>
      )}
    </section>
  );
}
