import { useEffect, useMemo, useState } from 'react';
import type { FlightDebriefRole, ProfileCsvResponse, ProfiledColumn, RoleBounds } from '../../lib/apiTypes';
import type { PlatformType } from '../../lib/types';
import { ColumnCombobox } from './ColumnCombobox';
import { displayName, fetchColumnDisplayNames, type ColumnDisplayNames } from '../../lib/columnDisplayNames';
import { unitNoteFor } from '../../../sahron/lib/adminProfile';
import { fetchColumnThresholds, saveColumnThresholds } from '../../lib/api';

/** Sentinel for "this role has no column in this file". */
const UNMAPPED = '';

/** The only two roles a unit toggle applies to — see column_mapping_store.py's
 * ALTITUDE_UNIT_ROLE_IDS (kept in sync by hand; small and stable enough that a
 * shared constant across languages isn't worth the extra plumbing). */
const ALTITUDE_UNIT_ROLE_IDS = new Set(['altitude', 'altitudeGps']);

export type ColumnMappingResult = {
  roleByColumn: Record<string, string>;
  ignoredColumns: string[];
  altitudeUnitByRole: Record<string, string>;
};

type Props = {
  platform: PlatformType;
  profile: ProfileCsvResponse;
  /** Called with the finished wiring — saves it server-side. */
  onConfirm: (mapping: ColumnMappingResult) => void;
  busy?: boolean;
  error?: string | null;
};

/**
 * The column-wiring screen — rendered inline in the admin page's "מיפוי
 * עמודות" tab (the only place this is used now; there is no upload-time flow
 * to wire mid-import anymore, so this has no overlay/modal chrome of its
 * own).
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
  platform, profile, onConfirm, busy, error,
}: Props) {
  const { roles, columns, savedMapping } = profile;

  const [names, setNames] = useState<ColumnDisplayNames>({});
  useEffect(() => { fetchColumnDisplayNames(platform).then(setNames); }, [platform]);

  // Min/max limits (see "חריגות בגיחה") are an admin-only concept, edited
  // right here alongside the mapping since both are keyed by role — kept in
  // its own store (a live CSV import shouldn't ever touch them), but saved
  // together with the mapping by the SAME button below: a separate "שמור
  // טווחים" action here used to be easy to miss (the mapping looked saved,
  // the thresholds silently weren't), which is exactly why entered limits
  // could look like they were never applied — the exceedance card had
  // nothing to work from because the values never reached the server.
  const [thresholds, setThresholds] = useState<Record<string, RoleBounds>>({});
  const [thresholdsBusy, setThresholdsBusy] = useState(false);
  const [thresholdsSaved, setThresholdsSaved] = useState(false);
  const [thresholdsError, setThresholdsError] = useState<string | null>(null);
  useEffect(() => {
    fetchColumnThresholds(platform).then((t) => setThresholds(t.thresholdsByRole));
  }, [platform]);

  const setBound = (roleId: string, key: 'min' | 'max', raw: string) => {
    const value = raw.trim() === '' ? null : Number(raw);
    setThresholds((prev) => {
      const next = { ...prev, [roleId]: { ...(prev[roleId] ?? { min: null, max: null }), [key]: value } };
      return next;
    });
    setThresholdsSaved(false);
  };

  const saveThresholds = async () => {
    setThresholdsBusy(true); setThresholdsError(null); setThresholdsSaved(false);
    try {
      const saved = await saveColumnThresholds(thresholds, platform);
      setThresholds(saved.thresholdsByRole);
      setThresholdsSaved(true);
    } catch (e) {
      setThresholdsError(e instanceof Error ? e.message : String(e));
    } finally {
      setThresholdsBusy(false);
    }
  };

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

  // "m" for an altitude role whose source reports meters instead of the app's
  // own feet — converted once at parse time (see METERS_TO_FEET in
  // parse_flights_from_csv.py). Absent means "already feet", the default.
  const [altitudeUnitByRole, setAltitudeUnitByRole] = useState<Record<string, string>>(
    () => savedMapping?.altitudeUnitByRole ?? {},
  );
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
  const combinedBusy = Boolean(busy) || thresholdsBusy;
  const canConfirm = missingRequired.length === 0 && hasTime && !combinedBusy;

  const unclaimed = columns.filter((c) => !roleByColumn[c.name] && !ignored.has(c.name));
  const visibleRoles = showOnlyMapped ? roles.filter((r) => columnByRole[r.id]) : roles;
  const mappedCount = Object.keys(columnByRole).length;

  const handleConfirm = () => {
    const out: Record<string, string> = {};
    for (const [roleId, column] of Object.entries(columnByRole)) {
      if (column) out[column] = roleId;
    }
    onConfirm({ roleByColumn: out, ignoredColumns: [...ignored], altitudeUnitByRole });
    void saveThresholds();
  };

  return (
    <div className="cm-dialog cm-inline" dir="rtl">
      <div className="cm-header">
        <div>
          <div className="cm-title">הגדרת חיבור נתונים</div>
          <div className="cm-subtitle">
            {profile.fileName} · {profile.headers.length} עמודות · {profile.rowCount.toLocaleString('he-IL')} שורות
            {savedMapping ? ' · נטען חיבור שמור' : ''}
          </div>
        </div>
      </div>

      <div className="cm-intro">
        הקובץ הזה משמש רק כדוגמה לשמות העמודות — הוא לא ייטען.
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
      {thresholdsError && <div className="cm-error">טווחים: {thresholdsError}</div>}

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
              <th className="cm-th-unit">יחידת מקור</th>
              <th className="cm-th-min">מינימום</th>
              <th className="cm-th-max">מקסימום</th>
            </tr>
          </thead>
          <tbody>
            {visibleRoles.map((role) => {
              const picked = columnByRole[role.id] ?? UNMAPPED;
              return (
                <tr key={role.id}>
                  <td className="cm-cell-role">
                    <div className="cm-role-label">
                      {role.required && <span className="cm-required">★</span>}
                      {role.label}
                      {role.unit && <span className="cm-role-unit"> ({role.unit})</span>}
                    </div>
                    {role.description && <div className="cm-role-desc">{role.description}</div>}
                    {/* What the CHOSEN column declares it is measured in, and
                        what will therefore happen to it on import. A source
                        whose position is in radians is converted rather than
                        plotted in the Gulf of Guinea, and saying so here is
                        what makes that visible instead of magic. */}
                    {picked !== UNMAPPED && unitNoteFor(picked) && (
                      <div className="cm-role-source-unit">{unitNoteFor(picked)}</div>
                    )}
                  </td>
                  <td className="cm-cell-col">
                    <ColumnCombobox
                      columns={columns}
                      value={picked}
                      disabled={busy}
                      onChange={(column) => handlePick(role.id, column)}
                      displayNames={names}
                      usedByLabel={(column) => {
                        const usedBy = roleByColumn[column];
                        if (!usedBy || usedBy === role.id) return null;
                        return roleLabelById.get(usedBy) ?? usedBy;
                      }}
                    />
                  </td>
                  <td className="cm-cell-unit">
                    {ALTITUDE_UNIT_ROLE_IDS.has(role.id) ? (
                      <label className="cm-unit-toggle">
                        <input
                          type="checkbox"
                          checked={altitudeUnitByRole[role.id] === 'm'}
                          disabled={busy}
                          onChange={(e) => {
                            setAltitudeUnitByRole((prev) => {
                              const next = { ...prev };
                              if (e.target.checked) next[role.id] = 'm'; else delete next[role.id];
                              return next;
                            });
                          }}
                        />
                        מטרים
                      </label>
                    ) : <span className="cm-sample-none">—</span>}
                  </td>
                  <td className="cm-cell-min">
                    {role.dataType === 'numeric' ? (
                      <input
                        type="number" className="db-input" dir="ltr"
                        value={thresholds[role.id]?.min ?? ''}
                        onChange={(e) => setBound(role.id, 'min', e.target.value)}
                      />
                    ) : <span className="cm-sample-none">—</span>}
                  </td>
                  <td className="cm-cell-max">
                    {role.dataType === 'numeric' ? (
                      <input
                        type="number" className="db-input" dir="ltr"
                        value={thresholds[role.id]?.max ?? ''}
                        onChange={(e) => setBound(role.id, 'max', e.target.value)}
                      />
                    ) : <span className="cm-sample-none">—</span>}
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
                  {displayName(names, c.name)}
                </button>
              ))}
          </div>
        </div>
      </div>

      <div className="cm-footer">
        <span className="cm-footer-note">
          {thresholdsSaved && !thresholdsError
            ? 'החיבור והטווחים נשמרו — ישמשו לכל טעינת גיחה הבאה.'
            : 'החיבור והטווחים (מינ׳/מקס׳) יישמרו יחד וישמשו לכל טעינת גיחה הבאה.'}
        </span>
        <div className="cm-actions">
          <button
            type="button"
            className="cm-btn cm-btn-primary"
            onClick={handleConfirm}
            disabled={!canConfirm}
            title={canConfirm ? 'שמור את החיבור והטווחים' : 'יש להשלים את שדות החובה'}
          >
            {combinedBusy ? 'שומר…' : 'שמור חיבור וטווחים'}
          </button>
        </div>
      </div>
    </div>
  );
}
