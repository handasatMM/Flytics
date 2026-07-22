"""Confirmed-mapping validation, ported from src/lib/schema/mapping.ts."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field

from app.lib.schema_roles import RoleSpec, get_role


@dataclass
class ExtraMapping:
    column: str
    storage: str  # 'Float64' | 'string'
    label: str | None = None


@dataclass
class ConfirmedMapping:
    role_by_column: dict[str, str]
    extras: list[ExtraMapping] = field(default_factory=list)


@dataclass
class MappingValidation:
    ok: bool
    errors: list[str] = field(default_factory=list)


def validate_mapping(mapping: ConfirmedMapping, roles: list[RoleSpec]) -> MappingValidation:
    errors: list[str] = []

    mapped = set(mapping.role_by_column.values())
    for role in roles:
        if role.required and role.id not in mapped:
            errors.append(f'Required role "{role.label}" ({role.id}) is not mapped.')

    counts = Counter(mapping.role_by_column.values())
    for rid, n in counts.items():
        if n > 1:
            r = get_role(rid, roles)
            label = r.label if r else rid
            errors.append(f'Role "{label}" is mapped to {n} columns.')

    for e in mapping.extras:
        if e.column in mapping.role_by_column:
            errors.append(f'Column "{e.column}" is both mapped to a role and listed as extra.')

    return MappingValidation(ok=len(errors) == 0, errors=errors)
