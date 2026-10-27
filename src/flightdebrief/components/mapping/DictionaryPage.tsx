import { useState } from 'react';
import { ColumnConfigTabs } from './ColumnConfigTabs';
import { useAuth } from '../../../lib/auth';
import { PLATFORM_LABELS, type PlatformType } from '../../lib/types';
import { normalizePlatformId } from '../../lib/platformIds';

/**
 * The two dictionaries, and nothing else.
 *
 * Deliberately not the admin screen's mapping page: that one also exposes
 * column wiring, thresholds and the database connection, none of which a base
 * administrator has any business touching. This screen is the subset that a
 * person who translates columns actually needs — the column-name dictionary
 * and the column-value dictionary — reachable from inside the Flight Debrief
 * module rather than from an unlisted admin route.
 *
 * Only the platforms granted to the signed-in person are listed. An owner sees
 * all four; a base administrator sees theirs. This is presentation only — the
 * server checks the platform on every save (see require_dictionary_access),
 * so a tab that should not be here would still refuse to save.
 */

/** סהרון has no database connection: its column sample comes from an uploaded
 * CSV instead. Everything past that point is identical. */
const SOURCE_BY_PLATFORM: Record<PlatformType, 'db' | 'csv'> = {
  shoval: 'db',
  kokhav: 'db',
  zeek: 'db',
  saharon: 'csv',
};

export function DictionaryPage({ onBack }: { onBack: () => void }) {
  const { platforms, canAdminister, loading } = useAuth();
  // Normalized: grants saved before the platform-id rename may still carry
  // an old id (see platformIds.ts).
  const allowed = platforms
    .map((p) => normalizePlatformId(p))
    .filter((p): p is PlatformType => p !== null);
  const [platform, setPlatform] = useState<PlatformType | null>(allowed[0] ?? null);

  const current = platform && allowed.includes(platform) ? platform : allowed[0] ?? null;

  return (
    <div className="debrief-root" dir="rtl">
      <div className="debrief-topbar">
        <button type="button" className="back-btn" onClick={onBack}>חזור</button>
        <div className="spacer" />
        <div className="brand">
          <img src="/top-logo.jpg" alt="" className="brand-logo-img" width={60} height={60} />
          <span className="brand-name">Flytics</span>
        </div>
      </div>

      <div className="dictionary-page">
        <div className="admin-head">
          <h1 className="admin-title">מילונים</h1>
          <p className="admin-subtitle">
            תרגום שמות עמודות וערכי עמודות. השינויים נשמרים בשרת וחלים על כל משתמשי המערכת.
          </p>
        </div>

        {loading ? (
          <p className="db-hint">בודק הרשאות…</p>
        ) : allowed.length === 0 ? (
          // Reachable only if a grant was revoked while the page was open —
          // the button that leads here is hidden without access.
          <div className="db-card">
            <p className="db-hint" style={{ margin: 0 }}>
              אין לך הרשאה לאף פלטפורמה. בעל הרשאה יכול להגדיר זאת במסך הניהול.
            </p>
          </div>
        ) : (
          <>
            {/* One platform and no choice to make: a tab strip of one is just
                furniture, so it is replaced by a plain statement of which
                platform this is. */}
            {allowed.length === 1 ? (
              <p className="db-hint">פלטפורמה: <b>{PLATFORM_LABELS[allowed[0]]}</b></p>
            ) : (
              <div className="dialog-tabs">
                {allowed.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`tab-btn ${current === p ? 'active' : ''}`}
                    onClick={() => setPlatform(p)}
                  >
                    {PLATFORM_LABELS[p]}
                  </button>
                ))}
              </div>
            )}

            {current && (
              <ColumnConfigTabs
                key={current}
                platform={current}
                source={SOURCE_BY_PLATFORM[current]}
                tabs={['names', 'codebook']}
                // Re-reading the source schema is an owner capability (it calls
                // the profile endpoints), so the panel only appears for one.
                allowRefetch={canAdminister}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
