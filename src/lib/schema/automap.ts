import type { ColumnProfile } from './profile';
import { ROLES, exactRoleMatch, normalizeName, getRole, type RoleSpec } from './roles';

/**
 * Proposed mapping for a single column.
 * `confidence` is a soft score to help the UI sort decisions:
 *   - 1.00: exact synonym match with compatible type
 *   - 0.75: fuzzy name match (substring/edit-distance)
 *   - 0.40: type-compatible but name is unrecognized (still shown, just low confidence)
 *   - null: unmapped — user must decide
 */
export type AutoMapProposal = {
  column: string;
  roleId: string | null;
  confidence: number;
  reason: string;
};

function typeCompatible(profileType: string, role: RoleSpec): boolean {
  if (role.anyType || role.dataType === profileType) return true;
  // angle_deg is a specialization of numeric; either profiles as numeric
  if (role.dataType === 'angle_deg' && profileType === 'numeric') return true;
  if (role.dataType === 'numeric' && profileType === 'angle_deg') return true;
  // timestamp columns sometimes profile as numeric if they're elapsed-seconds
  if (role.dataType === 'timestamp' && profileType === 'numeric') return true;
  // categorical often looks like text for small samples
  if (role.dataType === 'categorical' && profileType === 'text') return true;
  if (role.dataType === 'text' && profileType === 'categorical') return true;
  // the profiler has no dedicated 'date'/'boolean' inference — these show up as
  // text or (for booleans/low-cardinality dates) categorical
  if (role.dataType === 'date' && (profileType === 'text' || profileType === 'categorical')) return true;
  if (role.dataType === 'boolean' && (profileType === 'categorical' || profileType === 'text')) return true;
  return false;
}

/** Minimal Levenshtein — for fuzzy name matching with a small cutoff. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1]
        ? prev
        : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Propose a role (or null) for each profiled column. `roles` defaults to the
 * satellite-comms registry; pass a different registry (e.g. Supernova's) to reuse
 * this same matching logic against another app's schema. */
export function proposeMapping(profiles: ColumnProfile[], roles: RoleSpec[] = ROLES): AutoMapProposal[] {
  const used = new Set<string>(); // one role per column, don't double-map
  const proposals: AutoMapProposal[] = [];

  // Pass 1: exact synonym matches (highest confidence first).
  for (const p of profiles) {
    const hit = exactRoleMatch(p.name, roles);
    if (hit && !used.has(hit)) {
      const role = getRole(hit, roles);
      if (role && typeCompatible(p.inferredType, role)) {
        used.add(hit);
        proposals.push({
          column: p.name,
          roleId: hit,
          confidence: 1.0,
          reason: `exact match on "${p.name}"`,
        });
        continue;
      }
    }
    // placeholder; pass 2 will fill in
    proposals.push({ column: p.name, roleId: null, confidence: 0, reason: '' });
  }

  // Pass 2: fuzzy name match for remaining columns.
  const normalized = roles.map(r => ({
    role: r,
    keys: [r.id, ...r.synonyms].map(normalizeName),
  }));

  for (const prop of proposals) {
    if (prop.roleId) continue;
    const profile = profiles.find(p => p.name === prop.column)!;
    const colKey = normalizeName(prop.column);
    let best: { role: RoleSpec; score: number } | null = null;

    for (const { role, keys } of normalized) {
      if (used.has(role.id)) continue;
      if (!typeCompatible(profile.inferredType, role)) continue;
      for (const key of keys) {
        // Substring match is a strong signal
        if (colKey.includes(key) || key.includes(colKey)) {
          const score = 0.8;
          if (!best || score > best.score) best = { role, score };
        }
        // Edit-distance fallback for typos
        const dist = editDistance(colKey, key);
        const maxLen = Math.max(colKey.length, key.length);
        if (maxLen > 0 && dist / maxLen < 0.25) {
          const score = 0.7 * (1 - dist / maxLen);
          if (!best || score > best.score) best = { role, score };
        }
      }
    }

    if (best && best.score >= 0.6) {
      used.add(best.role.id);
      prop.roleId = best.role.id;
      prop.confidence = Math.min(0.85, best.score);
      prop.reason = `fuzzy match to "${best.role.label}"`;
    }
  }

  // Pass 3: leave remaining columns unmapped (they become extras by default).
  for (const prop of proposals) {
    if (!prop.roleId) {
      prop.reason = 'no role match — will be kept as extra column';
    }
  }

  return proposals;
}

/** Which required roles are still missing after applying the proposals? */
export function missingRequired(proposals: AutoMapProposal[], roles: RoleSpec[] = ROLES): RoleSpec[] {
  const mapped = new Set(proposals.map(p => p.roleId).filter(Boolean));
  return roles.filter(r => r.required && !mapped.has(r.id));
}
