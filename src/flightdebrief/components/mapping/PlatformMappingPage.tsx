import { useState } from 'react';
import { ColumnConfigTabs } from './ColumnConfigTabs';
import { PLATFORM_LABELS, type PlatformType } from '../../lib/types';
import { DEFAULT_PLATFORM } from '../../lib/platformIds';

const PLATFORMS: PlatformType[] = ['shoval', 'saharon', 'kokhav', 'zeek'];

// Which platforms have a real data source wired up today — the other two
// render a placeholder instead of the full mapping UI, same "visible but not
// yet available" treatment already used for the disabled platform buttons on
// the search screen.
const SOURCE_BY_PLATFORM: Partial<Record<PlatformType, 'db' | 'csv'>> = {
  shoval: 'db',
  saharon: 'csv',
};

type Props = {
  onBack: () => void;
};

/**
 * Full-page replacement for the old inline "חיבור נתונים" accordion — one tab
 * per platform, each with its own independent column mapping, Hebrew display
 * names, and exceedance thresholds (see the per-platform store restructure in
 * column_mapping_store.py and friends). Takes over the admin page's whole
 * main area; AdminPage itself still owns the outer "חזרה לאפליקציה" shell.
 *
 * Mounting the active tab's body with `key={platform}` forces a full remount
 * on tab switch — resets all of ColumnConfigTabs' local state for free and
 * safely discards any in-flight fetch from the previously-active tab, instead
 * of needing manual "platform changed, clear everything" effect plumbing.
 */
export function PlatformMappingPage({ onBack }: Props) {
  const [platform, setPlatform] = useState<PlatformType>(DEFAULT_PLATFORM);
  const source = SOURCE_BY_PLATFORM[platform];

  return (
    <div>
      <div className="admin-head">
        <button type="button" className="back-btn" onClick={onBack} style={{ marginBottom: '0.75rem' }}>
          חזרה להגדרות
        </button>
        <h1 className="admin-title">חיבור נתונים</h1>
        <p className="admin-subtitle">
          שיוך עמודות המקור לשדות שהמערכת קוראת, שם התצוגה בעברית לכל עמודה, וטווחי חריגה —
          בנפרד לכל פלטפורמה.
        </p>
      </div>

      <div className="dialog-tabs">
        {PLATFORMS.map((p) => (
          <button
            key={p}
            type="button"
            className={`tab-btn ${platform === p ? 'active' : ''}`}
            onClick={() => setPlatform(p)}
          >
            {PLATFORM_LABELS[p]}
          </button>
        ))}
      </div>

      <div key={platform}>
        {source ? (
          <ColumnConfigTabs platform={platform} source={source} />
        ) : (
          <div className="dc-card">
            <div className="dc-body-note">
              {PLATFORM_LABELS[platform]} — אין עדיין מקור נתונים מוגדר עבור פלטפורמה זו.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
