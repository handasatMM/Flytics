import { useEffect, useState } from 'react';
import { LogoLoaderInline } from '../../../components/LogoLoader';
import { fetchDbConfig } from '../../lib/api';
import type { DbConfig } from '../../lib/apiTypes';

/**
 * Replaces the old editable DB-connection form. Credentials are no longer
 * settable from the browser at all — only from the pod's environment (see
 * deploy/set-db-env.ps1) — so this card is documentation plus a read-only
 * status line, not a form. Removing the browser-editable path means the
 * live connection can never drift from what's actually configured on the
 * Deployment, the same reasoning behind moving the column mapping to
 * DB-only sampling and the certificate onto the PVC.
 */
export function DbConnectionInfoCard() {
  const [config, setConfig] = useState<DbConfig | null>(null);
  useEffect(() => { fetchDbConfig().then(setConfig).catch(() => {}); }, []);

  return (
    <div className="db-card">
      <div className="db-status-row">
        <span className={`dc-status ${config?.configured ? 'on' : 'off'}`}>
          {config === null ? <LogoLoaderInline size={16} /> : config.configured ? 'מחובר' : 'לא מוגדר'}
        </span>
        {config?.updatedAt && (
          <span className="dc-updated">עודכן {new Date(config.updatedAt * 1000).toLocaleString('he-IL')}</span>
        )}
      </div>
      {config && !config.configured && config.missing.length > 0 && (
        <div className="db-ok warn">חסרים שדות: <span dir="ltr">{config.missing.join(', ')}</span></div>
      )}

      <p className="db-hint">
        לא ניתן לעריכה מהדפדפן — נקרא ממשתני הסביבה של ה-pod בכל הפעלה. השורה למעלה סטטוס בלבד.
      </p>

      <div className="db-group-title">איפה זה שמור</div>
      <p className="db-hint">
        משתני סביבה על ה-Deployment (לא Secret, אלא אם הוגדר <span dir="ltr">flytics-db-credentials</span>).
        תעודת CA, אם נדרשת: <span dir="ltr">/app/backend/data/ca.pem</span> בנפח האחסון הקבוע.
      </p>

      <div className="db-group-title">איך משנים ערך</div>
      <p className="db-hint">
        לאחר <span dir="ltr">oc login</span> לפרויקט הנכון, מ-PowerShell (לא cmd):
      </p>
      <pre className="db-sql" dir="ltr">.\deploy\set-db-env.ps1</pre>
      <p className="db-hint">
        ממלאים בקובץ רק את השדות שרוצים לשנות; הסקריפט מפעיל מחדש את ה-pod אוטומטית.
        אימות: <span dir="ltr">oc rollout status deployment/flytics-app</span> ואז רענון הדף.
      </p>
    </div>
  );
}
