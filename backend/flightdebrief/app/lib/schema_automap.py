"""Automatic column -> role mapping proposals, ported from src/lib/schema/automap.ts."""

from __future__ import annotations

from dataclasses import dataclass

from app.lib.schema_profile import ColumnProfile
from app.lib.schema_roles import RoleSpec, exact_role_match, get_role, normalize_name


@dataclass
class AutoMapProposal:
    column: str
    role_id: str | None
    confidence: float
    reason: str


def _type_compatible(profile_type: str, role: RoleSpec) -> bool:
    if role.data_type == profile_type:
        return True
    if role.data_type == "angle_deg" and profile_type == "numeric":
        return True
    if role.data_type == "numeric" and profile_type == "angle_deg":
        return True
    if role.data_type == "timestamp" and profile_type == "numeric":
        return True
    if role.data_type == "categorical" and profile_type == "text":
        return True
    if role.data_type == "text" and profile_type in ("categorical", "numeric"):
        return True
    if role.data_type == "date" and profile_type in ("text", "categorical"):
        return True
    # 0/1-coded booleans (very common in real telemetry exports) profile as
    # "numeric", not "categorical"/"text" — without this, a boolean role never
    # matches a real 0/1 column at all, regardless of how exactly the column
    # name matches, and it silently falls through to unmapped "extras".
    if role.data_type == "boolean" and profile_type in ("categorical", "text", "numeric"):
        return True
    # channel3Quality accepts a three-level word ("High"/"Medium"/"Low", any
    # case) in addition to a real 0-100 percentage — see _parse_quality_level
    # in parse_flights_from_csv.py, which already reads both. A source that
    # reports it as words profiles as categorical/text, not numeric; without
    # this, such a column would never get auto-matched to the role at all,
    # even though the parser downstream already knows how to read it.
    if role.id == "channel3Quality" and profile_type in ("categorical", "text"):
        return True
    return False


def _edit_distance(a: str, b: str) -> int:
    if a == b:
        return 0
    if len(a) == 0:
        return len(b)
    if len(b) == 0:
        return len(a)
    dp = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        prev = dp[0]
        dp[0] = i
        for j in range(1, len(b) + 1):
            tmp = dp[j]
            dp[j] = prev if a[i - 1] == b[j - 1] else 1 + min(prev, dp[j], dp[j - 1])
            prev = tmp
    return dp[len(b)]


def propose_mapping(profiles: list[ColumnProfile], roles: list[RoleSpec]) -> list[AutoMapProposal]:
    used: set[str] = set()
    proposals: list[AutoMapProposal] = []

    # Pass 1: exact synonym matches (highest confidence first).
    for p in profiles:
        hit = exact_role_match(p.name, roles)
        if hit and hit not in used:
            role = get_role(hit, roles)
            if role and _type_compatible(p.inferred_type, role):
                used.add(hit)
                proposals.append(
                    AutoMapProposal(column=p.name, role_id=hit, confidence=1.0, reason=f'exact match on "{p.name}"')
                )
                continue
        proposals.append(AutoMapProposal(column=p.name, role_id=None, confidence=0.0, reason=""))

    # Pass 2: fuzzy name match for remaining columns.
    normalized = [(r, [normalize_name(k) for k in [r.id, *r.synonyms]]) for r in roles]
    profiles_by_name = {p.name: p for p in profiles}

    for prop in proposals:
        if prop.role_id:
            continue
        profile = profiles_by_name[prop.column]
        col_key = normalize_name(prop.column)
        best: tuple[RoleSpec, float] | None = None

        for role, keys in normalized:
            if role.id in used:
                continue
            if not _type_compatible(profile.inferred_type, role):
                continue
            for key in keys:
                if col_key in key or key in col_key:
                    score = 0.8
                    if best is None or score > best[1]:
                        best = (role, score)
                dist = _edit_distance(col_key, key)
                max_len = max(len(col_key), len(key))
                if max_len > 0 and dist / max_len < 0.25:
                    score = 0.7 * (1 - dist / max_len)
                    if best is None or score > best[1]:
                        best = (role, score)

        if best and best[1] >= 0.6:
            used.add(best[0].id)
            prop.role_id = best[0].id
            prop.confidence = min(0.85, best[1])
            prop.reason = f'fuzzy match to "{best[0].label}"'

    # Pass 3: leave remaining columns unmapped (they become extras by default).
    for prop in proposals:
        if not prop.role_id:
            prop.reason = "no role match — will be kept as extra column"

    return proposals


def missing_required(proposals: list[AutoMapProposal], roles: list[RoleSpec]) -> list[RoleSpec]:
    mapped = {p.role_id for p in proposals if p.role_id}
    return [r for r in roles if r.required and r.id not in mapped]
