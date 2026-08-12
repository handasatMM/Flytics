import { useMemo, useState } from 'react';
import type { FlightDebriefRole, ProfileCsvResponse, ProfiledColumn } from '../../lib/apiTypes';
import { ColumnCombobox } from './ColumnCombobox';

/** Sentinel for "this role has no column in this file". */
const UNMAPPED = '';

export type ColumnMappingResult = {
  roleByColumn: Record<string, string>;
  ignoredColumns: string[];
};

type Props = {
  profile: ProfileCsvResponse;
  /** Called with the finished wiring. `remember` asks the caller to persist it
   * server-side so it doesn't have to be redone next time. */
  onConfirm: (mapping: ColumnMappingResult, remember: boolean) => void;
  onCancel: () => void;
  busy?: boolean;
  error?: string | null;
  /**
   * `import` (the default) wires a file that's on its way in — confirming
   * loads it. `configure` is the standalone data-connection flow: the file was
   * only supplied as a column sample, so confirming saves the wiring and
   * imports nothing.
   */
  mode?: 'import' | 'configure';
};

/**
 * The column-wiring screen, shown once per source schema.
 *
 * Laid out role-first — one row per thing the app needs, each with a dropdown
 * of the file's real columns — rather than column-first. That direction is
 * what makes the wiring exact: a role can physically only hold one column, so
 * the one-to-one constraint is structural instead of something the user has to
 * avoid violating. Picking a column already used elsewhere clears it from the
 * other role rather than quietly feeding one column into two roles.
 *
 * Columns not claimed by any role are still imported and still show up in the
 * personal-dashboard tab (which binds to raw columns, not roles); the "ignore"
 * list is for columns that should be dropped entirely.
 */
export function ColumnMappingDialog({
  profile, onConfirm, onCancel, busy, error, mode = 'import',
}: Props) {
  const { roles, columns, savedMapping } = profile;
  const configuring = mode === 'configure';

  const columnByName = useMemo(() => {
    const m = new Map<string, ProfiledColumn>();
    for (const c of columns) m.set(c.name, c);
    return m;
  }, [columns]);

  // State is keyed by ROLE (role id -> column name), the inverse of what the
  // API stores. It's converted back on confirm.
  const [columnByRole, setColumnByRole] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    // A previously saved wiring wins over auto-detection for every column the
    // file still has — that's the whole point of saving it. Anything the saved
    // mapping doesn't cover falls back to this file's auto-proposal.
    const savedRoleByColumn = savedMapping?.roleByColumn ?? {};
    for (const [column, roleId] of Object.entries(savedRoleByColumn)) {
      if (columnByName.has(column)) initial[roleId] = column;
    }
    for (const c of columns) {
      if (c.proposedRoleId && !initial[c.proposedRoleId]) initial[c.proposedRoleId] = c.name;
    }
    return initial;
  });

  const [ignored, setIgnored] = useState<Set<string>>(
    () => new Set(savedMapping?.ignoredColumns?.filter((c) => columnByName.has(c)) ?? []),
  );
  // Saving IS the action when configuring, so there's nothing to opt out of.
  const [remember, setRemember] = useState(true);
  const [showOnlyMapped, setShowOnlyMapped] = useState(false);

  /** column name -> role id currently claiming it, for the "already used" hint. */
  const roleByColumn = useMemo(() => {
    const m: Record<string, string> = {};
    for (const [roleId, column] of Object.entries(columnByRole)) {
      if (column) m[column] = roleId;
    }
    return m;
  }, [columnByRole]);

  const roleLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of roles) m.set(r.id, r.label);
    return m;
  }, [roles]);

  const handlePick = (roleId: string, column: string) => {
    setColumnByRole((prev) => {
      const next = { ...prev };
      if (column === UNMAPPED) {
        delete next[roleId];
        return next;
      }
      // One column can only feed one role: take it away from whoever had it.
      for (const [otherRole, otherColumn] of Object.entries(next)) {
        if (otherRole !== roleId && otherColumn === column) delete next[otherRole];
      }
      next[roleId] = column;
      return next;
    });
    // A column being wired to a role can't also be on the ignore list.
    if (column !== UNMAPPED) {
      setIgnored((prev) => {
        if (!prev.has(column)) return prev;
        const next = new Set(prev);
        next.delete(column);
        return next;
      });
    }
  };

  const toggleIgnored = (column: string) => {
    setIgnored((prev) => {
      const next = new Set(prev);
      if (next.has(column)) next.delete(column);
      else next.add(column);
      return next;
    });
    // Ignoring a column releases whatever role was holding it.
    setColumnByRole((prev) => {
      const holder = Object.entries(prev).find(([, c]) => c === column);
      if (!holder) return prev;
      const next = { ...prev };
      delete next[holder[0]];
      return next;
    });
  };

  const missingRequired = roles.filter((r) => r.required && !columnByRole[r.id]);
  // Time is expressed either as one combined timestamp column or as a date +
  // time pair; the backend accepts either, so the dialog has to check the same
  // condition rather than marking any single one of the three "required".
  const hasTime = Boolean(columnByRole.timestamp) || Boolean(columnByRole.date && columnByRole.time);
  const canConfirm = missingRequired.length === 0 && hasTime && !busy;

  const unclaimed = columns.filter((c) => !roleByColumn[c.name] && !ignored.has(c.name));
  const visibleRoles = showOnlyMapped ? roles.filter((r) => columnByRole[r.id]) : roles;
  const mappedCount = Object.keys(columnByRole).length;

  const handleConfirm = () => {
    const out: Record<string, string> = {};
    for (const [roleId, column] of Object.entries(columnByRole)) {
      if (column) out[column] = roleId;
    }
    onConfirm({ roleByColumn: out, ignoredColumns: [...ignored] }, remember);
  };

  return (
    <div className="cm-overlay" dir="rtl">
      <div className="cm-dialog">
        <div className="cm-header">
          <div>
            <div className="cm-title">
              {configuring ? 'הגדרת חיבור נתונים' : 'חיבור עמודות הקובץ לשדות המערכת'}
            </div>
            <div className="cm-subtitle">
              {profile.fileName} · {profile.headers.length} עמודות · {profile.rowCount.toLocaleString('he-IL')} שורות
              {savedMapping ? ' · נטען חיבור שמור' : ''}
            </div>
          </div>
          <button type="button" className="cm-close" onClick={onCancel} disabled={busy}>×</button>
        </div>

        <div className="cm-intro">
          {configuring
            ? 'הקובץ הזה משמש רק כדוגמה לשמות העמודות — הוא לא ייטען. '
            : ''}
          לכל שדה שהמערכת צריכה, בחר את העמודה המתאימה מהקובץ. החיבור הוא אחד-לאחד:
          עמודה שכבר משויכת לשדה אחר תשוחרר ממנו אוטומטית.
          שדות עם ★ הם חובה. עמודות שלא שויכו לאף שדה עדיין נטענות וזמינות בלשונית הדאשבורד האישי.
        </div>

        {missingRequired.length > 0 && (
          <div className="cm-warning">
            חסרים שדות חובה: {missingRequired.map((r) => r.label).join(', ')}
          </div>
        )}
        {!hasTime && (
          <div className="cm-warning">
            חובה לשייך עמודת חותמת זמן (Timestamp), או את שתי העמודות תאריך + שעה.
          </div>
        )}
        {error && <div className="cm-error">{error}</div>}

        <div className="cm-toolbar">
          <label className="cm-check">
            <input
              type="checkbox"
              checked={showOnlyMapped}
              onChange={(e) => setShowOnlyMapped(e.target.checked)}
            />
            הצג רק שדות משויכים ({mappedCount})
          </label>
          <span className="cm-toolbar-spacer" />
          <span className="cm-count">{unclaimed.length} עמודות לא משויכות · {ignored.size} מוסתרות</span>
        </div>

        <div className="cm-body">
          <table className="cm-table">
            <thead>
              <tr>
                <th className="cm-th-role">שדה במערכת</th>
                <th className="cm-th-col">עמודה בקובץ</th>
                <th className="cm-th-sample">דוגמה מהנתונים</th>
              </tr>
            </thead>
            <tbody>
              {visibleRoles.map((role) => {
                const picked = columnByRole[role.id] ?? UNMAPPED;
                const profileForPicked = picked ? columnByName.get(picked) : undefined;
                return (
                  <tr
                    key={role.id}
                    className={`${role.required && !picked ? 'cm-row-missing' : ''} ${picked ? 'cm-row-mapped' : ''}`}
                  >
                    <td className="cm-cell-role">
                      <div className="cm-role-label">
                        {role.required && <span className="cm-required">★</span>}
                        {role.label}
                        {role.unit && <span className="cm-role-unit"> ({role.unit})</span>}
                      </div>
                      <div className="cm-role-id">{role.id}</div>
                      {role.description && <div className="cm-role-desc">{role.description}</div>}
                    </td>
                    <td className="cm-cell-col">
                      <ColumnCombobox
                        columns={columns}
                        value={picked}
                        disabled={busy}
                        onChange={(column) => handlePick(role.id, column)}
                        usedByLabel={(column) => {
                          const usedBy = roleByColumn[column];
                          if (!usedBy || usedBy === role.id) return null;
                          return roleLabelById.get(usedBy) ?? usedBy;
                        }}
                      />
                    </td>
                    <td className="cm-cell-sample">
                      {profileForPicked ? (
                        <>
                          <div className="cm-sample-type">{profileForPicked.inferredType}</div>
                          <div className="cm-sample-values" title={profileForPicked.examples.join(', ')}>
                            {profileForPicked.examples.slice(0, 3).join(' · ') || '—'}
                          </div>
                        </>
                      ) : (
                        <span className="cm-sample-none">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="cm-unclaimed">
            <div className="cm-unclaimed-title">
              עמודות שלא שויכו לשדה ({unclaimed.length})
            </div>
            <div className="cm-unclaimed-note">
              אלו נטענות כמו שהן וזמינות בדאשבורד האישי. סמן עמודה כדי להסתיר אותה לגמרי.
            </div>
            <div className="cm-chips">
              {columns
                .filter((c) => !roleByColumn[c.name])
                .map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    className={`cm-chip ${ignored.has(c.name) ? 'ignored' : ''}`}
                    onClick={() => toggleIgnored(c.name)}
                    disabled={busy}
                    title={c.examples.slice(0, 3).join(', ')}
                  >
                    {c.name}
                  </button>
                ))}
            </div>
          </div>
        </div>

        <div className="cm-footer">
          {configuring ? (
            <span className="cm-footer-note">החיבור יישמר בשרת וישמש לכל העלאה הבאה.</span>
          ) : (
            <label className="cm-check">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                disabled={busy}
              />
              שמור את החיבור הזה לפעמים הבאות
            </label>
          )}
          <div className="cm-actions">
            <button type="button" className="cm-btn cm-btn-ghost" onClick={onCancel} disabled={busy}>
              ביטול
            </button>
            <button
              type="button"
              className="cm-btn cm-btn-primary"
              onClick={handleConfirm}
              disabled={!canConfirm}
              title={canConfirm
                ? (configuring ? 'שמור את החיבור' : 'טען את הקובץ עם החיבור הזה')
                : 'יש להשלים את שדות החובה'}
            >
              {busy
                ? (configuring ? 'שומר…' : 'טוען…')
                : (configuring ? 'שמור חיבור' : 'טען קובץ')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
