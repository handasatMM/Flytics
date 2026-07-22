"""
Generic role-registry types and lookup helpers, ported from src/lib/schema/roles.ts.
Only the reusable matching machinery is ported — the TS file's default `ROLES`
array is a different app's (satellite-comms) schema and is never used by
Flight Debrief, which always passes its own `FLIGHTDEBRIEF_ROLES` explicitly.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

RoleDataType = str  # 'numeric' | 'angle_deg' | 'timestamp' | 'date' | 'categorical' | 'text' | 'boolean'


@dataclass(frozen=True)
class RoleSpec:
    id: str
    label: str
    data_type: RoleDataType
    required: bool
    storage: str  # 'Float64' | 'Float32' | 'string'
    core: bool
    synonyms: list[str] = field(default_factory=list)
    unit: str | None = None
    description: str | None = None


_STRIP_SEPARATORS_RE = re.compile(r"[\s_\-./]+")
_STRIP_NON_ALNUM_RE = re.compile(r"[^a-z0-9]")


def normalize_name(name: str) -> str:
    lowered = name.lower()
    lowered = _STRIP_SEPARATORS_RE.sub("", lowered)
    return _STRIP_NON_ALNUM_RE.sub("", lowered)


def _build_synonym_index(roles: list[RoleSpec]) -> dict[str, str]:
    idx: dict[str, str] = {}
    for role in roles:
        for syn in [role.id, *role.synonyms]:
            idx[normalize_name(syn)] = role.id
    return idx


def exact_role_match(column_name: str, roles: list[RoleSpec]) -> str | None:
    return _build_synonym_index(roles).get(normalize_name(column_name))


def get_role(role_id: str, roles: list[RoleSpec]) -> RoleSpec | None:
    for r in roles:
        if r.id == role_id:
            return r
    return None


def required_roles(roles: list[RoleSpec]) -> list[RoleSpec]:
    return [r for r in roles if r.required]
