import { ROLES, getRole, type RoleSpec } from './roles';

/**
 * A confirmed column → role mapping, plus the list of extras to keep as-is.
 * This is the contract produced by the mapping dialog and consumed by the parser.
 */
export type ConfirmedMapping = {
  // column header → role id   (or omitted if the column is an extra)
  roleByColumn: Record<string, string>;
  // columns the user chose to keep as untyped extras (verbatim string)
  // OR typed extras (numeric) — the profiler's inferred type is carried along
  extras: Array<{
    column: string;
    storage: 'Float64' | 'string';
    label?: string;
  }>;
};

export type MappingValidation =
  | { ok: true }
  | { ok: false; errors: string[] };

export function validateMapping(mapping: ConfirmedMapping, roles: RoleSpec[] = ROLES): MappingValidation {
  const errors: string[] = [];

  // 1. Required roles must be present.
  const mapped = new Set(Object.values(mapping.roleByColumn));
  for (const role of roles) {
    if (role.required && !mapped.has(role.id)) {
      errors.push(`Required role "${role.label}" (${role.id}) is not mapped.`);
    }
  }

  // 2. No role can be mapped twice.
  const counts = new Map<string, number>();
  for (const rid of Object.values(mapping.roleByColumn)) {
    counts.set(rid, (counts.get(rid) ?? 0) + 1);
  }
  for (const [rid, n] of counts) {
    if (n > 1) {
      const r = getRole(rid, roles);
      errors.push(`Role "${r?.label ?? rid}" is mapped to ${n} columns.`);
    }
  }

  // 3. No column can be in both roleByColumn and extras.
  for (const e of mapping.extras) {
    if (mapping.roleByColumn[e.column]) {
      errors.push(`Column "${e.column}" is both mapped to a role and listed as extra.`);
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Build the inverse mapping (role id → column header) for the parser. */
export function invert(mapping: ConfirmedMapping): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [col, rid] of Object.entries(mapping.roleByColumn)) {
    out[rid] = col;
  }
  return out;
}
