"""
Persistence for the saved column mapping — the one-time "wiring" between the
app's roles and a source file's real column names.

Stored server-side rather than in the browser because the mapping is applied
during parsing, which happens here; keeping it next to the parser means one
mapping serves every user hitting this backend, survives a browser reset, and
is a plain file an operator can inspect or check into config management.

The file is a single object:

    {
      "version": 1,
      "updatedAt": 1765432100,
      "roleByColumn": { "<source column name>": "<role id>", ... },
      "ignoredColumns": ["<source column name>", ...]
    }

`roleByColumn` is keyed by column (not by role) to match the shape the parser
and `meta.mapping` already use, and because the one-to-one constraint is
enforced on save: a role may appear at most once as a value.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.http_error import HttpError

STORE_VERSION = 1

# Overridable so a container deployment can point at a mounted volume instead
# of the image's own (ephemeral) filesystem.
_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "column_mapping.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_MAPPING_PATH", _DEFAULT_PATH))

_VALID_ROLE_IDS = {r.id for r in FLIGHTDEBRIEF_ROLES}


@dataclass
class SavedMapping:
    role_by_column: dict[str, str] = field(default_factory=dict)
    ignored_columns: list[str] = field(default_factory=list)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "roleByColumn": self.role_by_column,
            "ignoredColumns": self.ignored_columns,
        }


def validate_role_by_column(role_by_column: dict[str, str]) -> None:
    """Enforces the exact, one-to-one contract the mapping screen promises.

    Rejected rather than silently repaired: a mapping that quietly dropped an
    unknown role, or let two columns feed the same role, would produce a
    plausible-looking report built on the wrong data.
    """
    if not isinstance(role_by_column, dict):
        raise HttpError(400, "INVALID_MAPPING", "roleByColumn must be an object of column -> role id.")

    seen_roles: dict[str, str] = {}
    for column, role_id in role_by_column.items():
        if not isinstance(column, str) or not column:
            raise HttpError(400, "INVALID_MAPPING", "Every mapping key must be a non-empty column name.")
        if role_id not in _VALID_ROLE_IDS:
            raise HttpError(
                400,
                "INVALID_MAPPING",
                f'Unknown role "{role_id}" for column "{column}".',
                {"column": column, "roleId": role_id},
            )
        if role_id in seen_roles:
            raise HttpError(
                400,
                "INVALID_MAPPING",
                f'Role "{role_id}" is mapped to two columns: "{seen_roles[role_id]}" and "{column}". '
                "Each role must come from exactly one column.",
                {"roleId": role_id, "columns": [seen_roles[role_id], column]},
            )
        seen_roles[role_id] = column


def parse_mapping_payload(payload: object) -> SavedMapping:
    """Validates an incoming mapping (from a save request or an upload's
    override field) and normalizes it into a SavedMapping."""
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_MAPPING", "Expected a mapping object.")

    role_by_column = payload.get("roleByColumn") or {}
    validate_role_by_column(role_by_column)

    ignored = payload.get("ignoredColumns") or []
    if not isinstance(ignored, list) or any(not isinstance(c, str) for c in ignored):
        raise HttpError(400, "INVALID_MAPPING", "ignoredColumns must be a list of column names.")

    overlap = sorted(set(ignored) & set(role_by_column))
    if overlap:
        raise HttpError(
            400,
            "INVALID_MAPPING",
            f"Column(s) both mapped and ignored: {', '.join(overlap)}.",
            {"columns": overlap},
        )

    return SavedMapping(role_by_column=dict(role_by_column), ignored_columns=list(ignored))


def load_mapping() -> SavedMapping | None:
    """The saved mapping, or None if nothing has been saved yet.

    A corrupt or unreadable file is treated as "nothing saved" rather than
    raising: the mapping screen can always be used to write a fresh one, and
    failing the whole upload over it would leave no way back.
    """
    try:
        text = STORE_PATH.read_text(encoding="utf-8")
    except (OSError, ValueError):
        return None
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None

    role_by_column = data.get("roleByColumn")
    if not isinstance(role_by_column, dict):
        return None
    # Drop entries naming a role this build no longer has, so an older saved
    # file still loads (minus the stale rows) instead of failing outright.
    cleaned = {c: r for c, r in role_by_column.items() if isinstance(c, str) and r in _VALID_ROLE_IDS}
    ignored = data.get("ignoredColumns")

    return SavedMapping(
        role_by_column=cleaned,
        ignored_columns=[c for c in ignored if isinstance(c, str)] if isinstance(ignored, list) else [],
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def clear_mapping() -> bool:
    """Deletes the saved mapping. Returns whether there was one to delete, so
    the caller can tell "cleared" from "nothing was there"."""
    try:
        STORE_PATH.unlink()
        return True
    except FileNotFoundError:
        return False


def save_mapping(mapping: SavedMapping) -> SavedMapping:
    mapping.updated_at = int(time.time())
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written mapping behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(mapping.to_json(), fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return mapping
