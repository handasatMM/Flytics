import { useState, useMemo } from 'react';
import type { ColumnProfile, AutoMapProposal, ConfirmedMapping, RoleSpec } from '../../lib/schema';
import { ROLES, missingRequired, validateMapping } from '../../lib/schema';

type Props = {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
  /** Also hands back the raw per-column choices (role | 'extra' | 'ignore'),
   * which is what a saved connection keeps. */
  onConfirm: (mapping: ConfirmedMapping, choices: Record<string, string>) => void;
  onCancel: () => void;
  /** Start from these choices instead of the auto-proposal (a saved connection). */
  initialChoices?: Record<string, string>;
  /** Overrides for the window's title and confirm button (e.g. editing a
   * saved connection, where confirming saves rather than imports). */
  title?: string;
  confirmLabel?: string;
  /** A line under the title, e.g. that the choice will be remembered. */
  note?: string;
  /** Roles the confirm button also requires (satcom multi-aircraft: tailId). */
  requireRoles?: string[];
  // Defaults to the satellite-comms role registry; pass a different one (e.g.
  // Supernova's) to reuse this same dialog against another app's schema.
  roles?: RoleSpec[];
};

/**
 * Interactive role-mapping dialog.
 *
 * For each column we let the user:
 *   - accept the auto-proposed role
 *   - override with a different role
 *   - drop to "extras" (kept with its raw values)
 *   - ignore the column entirely (not stored)
 *
 * Required roles that are missing block the Confirm button.
 */
export function SchemaMappingDialog({
  fileName, headers, profiles, proposals, sampleRows, onConfirm, onCancel, roles = ROLES,
  initialChoices, title, confirmLabel, note, requireRoles,
}: Props) {
  // State: per column, its choice — role id | 'extra' | 'ignore'
  const initial = useMemo(() => {
    if (initialChoices) return { ...initialChoices };
    const m: Record<string, string> = {};
    for (const p of proposals) {
      m[p.column] = p.roleId ?? 'extra';
    }
    return m;
  }, [proposals, initialChoices]);

  const [choices, setChoices] = useState(initial);

  // Derive current mapping from choices
  const mapping: ConfirmedMapping = useMemo(() => {
    const roleByColumn: Record<string, string> = {};
    const extras: ConfirmedMapping['extras'] = [];
    for (const col of headers) {
      const choice = choices[col];
      if (!choice || choice === 'ignore') continue;
      if (choice === 'extra') {
        const p = profiles.find(x => x.name === col);
        const storage: 'Float64' | 'string' =
          p?.inferredType === 'numeric' || p?.inferredType === 'angle_deg' ? 'Float64' : 'string';
        extras.push({ column: col, storage, label: col });
      } else {
        roleByColumn[col] = choice;
      }
    }
    return { roleByColumn, extras };
  }, [choices, headers, profiles]);

  const validation = useMemo(() => {
    const base = validateMapping(mapping, roles);
    const mapped = new Set(Object.values(mapping.roleByColumn));
    const extra = (requireRoles ?? [])
      .filter((r) => !mapped.has(r))
      .map((r) => `Required role "${roles.find((x) => x.id === r)?.label ?? r}" (${r}) is not mapped.`);
    if (extra.length === 0) return base;
    return { ok: false as const, errors: [...(base.ok ? [] : base.errors), ...extra] };
  }, [mapping, roles, requireRoles]);
  const missing = useMemo(() => missingRequired(
    headers.map(col => ({
      column: col,
      roleId: choices[col] && choices[col] !== 'extra' && choices[col] !== 'ignore' ? choices[col] : null,
      confidence: 0,
      reason: '',
    })),
    roles,
  ), [choices, headers, roles]);

  // Prevent the same role being assigned to multiple columns
  const roleUsage = useMemo(() => {
    const u = new Map<string, string>();
    for (const [col, rid] of Object.entries(choices)) {
      if (rid && rid !== 'extra' && rid !== 'ignore') u.set(rid, col);
    }
    return u;
  }, [choices]);

  const handleChange = (col: string, value: string) => {
    setChoices(c => {
      const next = { ...c };
      // If assigning a role already used elsewhere, move the other column to 'extra'
      if (value !== 'extra' && value !== 'ignore') {
        for (const [otherCol, rid] of Object.entries(next)) {
          if (otherCol !== col && rid === value) next[otherCol] = 'extra';
        }
      }
      next[col] = value;
      return next;
    });
  };

  const typeLabel = (p?: ColumnProfile) => {
    if (!p) return '';
    const t = p.inferredType;
    if (t === 'numeric' || t === 'angle_deg') {
      if (p.numericRange) {
        const r = p.numericRange;
        return `numeric [${r.min.toFixed(1)} … ${r.max.toFixed(1)}]`;
      }
      return 'numeric';
    }
    return t;
  };

  return (
    <div className="schema-dialog-overlay">
      <div className="schema-dialog">
        <div className="sd-header">
          <div>
            <div className="sd-title">{title ?? 'Map columns to roles'}</div>
            <div className="sd-subtitle">{fileName} · {headers.length} columns · sampled {sampleRows.length} rows</div>
            {note && <div className="sd-subtitle sd-note" dir="rtl">{note}</div>}
          </div>
          <button className="sd-close" onClick={onCancel}>×</button>
        </div>

        <div className="sd-body">
          <div className="sd-intro">
            I've inspected the first {sampleRows.length} rows and proposed roles below.
            Required roles (marked ★) must be assigned. Unknown columns default to <em>extra</em> —
            they'll still be kept and visible in the telemetry grid.
          </div>

          {missing.length > 0 && (
            <div className="sd-warning">
              ⚠ Missing required roles: {missing.map(r => r.label).join(', ')}
            </div>
          )}
          {!validation.ok && missing.length === 0 && (
            <div className="sd-warning">⚠ {validation.errors.join(' ')}</div>
          )}

          <table className="sd-table">
            <thead>
              <tr>
                <th>Column</th>
                <th>Detected</th>
                <th>Example</th>
                <th>Role</th>
                <th>Confidence</th>
              </tr>
            </thead>
            <tbody>
              {headers.map(col => {
                const p = profiles.find(x => x.name === col);
                const prop = proposals.find(x => x.column === col);
                const choice = choices[col] ?? 'extra';
                const isConfident = prop?.roleId && choice === prop.roleId && prop.confidence >= 0.9;
                return (
                  <tr key={col} className={choice === 'ignore' ? 'sd-row-ignored' : ''}>
                    <td className="sd-col-name">{col}</td>
                    <td className="sd-col-type">{typeLabel(p)}</td>
                    <td className="sd-col-example" title={p?.examples.join(', ')}>
                      {p?.examples[0] ?? ''}
                    </td>
                    <td>
                      <select
                        className="sd-select"
                        value={choice}
                        onChange={e => handleChange(col, e.target.value)}
                      >
                        <option value="extra">— keep as extra —</option>
                        <option value="ignore">— ignore —</option>
                        <optgroup label="Core roles">
                          {roles.map(r => {
                            const usedBy = roleUsage.get(r.id);
                            const disabled = usedBy && usedBy !== col;
                            return (
                              <option
                                key={r.id}
                                value={r.id}
                                disabled={disabled || false}
                              >
                                {r.required ? '★ ' : ''}{r.label}{r.unit ? ` (${r.unit})` : ''}
                                {disabled ? ` — used by ${usedBy}` : ''}
                              </option>
                            );
                          })}
                        </optgroup>
                      </select>
                    </td>
                    <td className="sd-confidence">
                      {prop?.roleId && choice === prop.roleId ? (
                        <span className={isConfident ? 'conf-high' : 'conf-mid'}>
                          {Math.round((prop.confidence ?? 0) * 100)}%
                        </span>
                      ) : (
                        <span className="conf-none">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="sd-footer">
          <div className="sd-summary">
            {Object.values(mapping.roleByColumn).length} roles mapped ·{' '}
            {mapping.extras.length} extras ·{' '}
            {headers.filter(h => choices[h] === 'ignore').length} ignored
          </div>
          <div className="sd-actions">
            <button className="sd-btn sd-btn-ghost" onClick={onCancel}>Cancel</button>
            <button
              className="sd-btn sd-btn-primary"
              disabled={!validation.ok}
              onClick={() => onConfirm(mapping, choices)}
              title={validation.ok ? (confirmLabel ?? 'Import with this mapping') : validation.errors.join('\n')}
            >
              {confirmLabel ?? 'Import'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
