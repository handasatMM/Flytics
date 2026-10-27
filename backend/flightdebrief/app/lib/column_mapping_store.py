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
from app.lib.fd_types import PlatformType
from app.lib.platform_ids import (
    normalize_platform_id,
    platform_store_path,
    platform_store_read_path,
    remove_legacy_platform_files,
)
from app.lib.http_error import HttpError

STORE_VERSION = 1

# Overridable so a container deployment can point at a mounted volume instead
# of the image's own (ephemeral) filesystem. This bare path is also the
# pre-multi-platform LEGACY file (see _platform_path/load_mapping below) —
# the default platform (see platform_ids.py) transparently keeps reading it
# until its first save under the per-platform layout.
_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "column_mapping.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_MAPPING_PATH", _DEFAULT_PATH))

_VALID_ROLE_IDS = {r.id for r in FLIGHTDEBRIEF_ROLES}

# Roles whose source column might genuinely be reported in meters instead of
# feet (the app's own unit everywhere altitude is shown/computed) — see the
# mapping screen's per-role unit toggle, and _quality_column-style special
# casing in parse_flights_from_csv.py for where the conversion is applied.
# Kept narrow and explicit rather than a general per-role-unit system: unit
# ambiguity is a real, reported problem specifically for altitude, not
# something the rest of the schema has asked for yet.
ALTITUDE_UNIT_ROLE_IDS = {"altitude", "altitudeGps"}


def _platform_path(platform: PlatformType) -> Path:
    """Each platform gets its own whole file rather than one shared
    platform-keyed JSON object — the atomic-write below replaces the whole
    file on every save, so a shared file would need read-modify-write, which
    races two platforms' saves against each other with no locking anywhere in
    this store layer. Separate files make that race impossible."""
    return platform_store_path(STORE_PATH, normalize_platform_id(platform))


@dataclass
class SavedMapping:
    role_by_column: dict[str, str] = field(default_factory=dict)
    ignored_columns: list[str] = field(default_factory=list)
    # Role id -> "m", for an altitude role whose source is in meters and needs
    # converting to feet. Absence (or "ft") means "no conversion" — the
    # overwhelmingly common case, so only the exception is ever stored.
    altitude_unit_by_role: dict[str, str] = field(default_factory=dict)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "roleByColumn": self.role_by_column,
            "ignoredColumns": self.ignored_columns,
            "altitudeUnitByRole": self.altitude_unit_by_role,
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

    raw_units = payload.get("altitudeUnitByRole") or {}
    if not isinstance(raw_units, dict):
        raise HttpError(400, "INVALID_MAPPING", 'altitudeUnitByRole must be an object of role id -> "m".')
    # Only "m" is ever stored — an unrecognized role id or any other unit
    # value is silently dropped rather than rejected, same tolerance as a
    # stale role id elsewhere in this store: this field is a convenience
    # toggle, not a contract worth failing the whole save over.
    altitude_unit_by_role = {
        role_id: "m" for role_id, unit in raw_units.items()
        if role_id in ALTITUDE_UNIT_ROLE_IDS and unit == "m"
    }

    return SavedMapping(
        role_by_column=dict(role_by_column),
        ignored_columns=list(ignored),
        altitude_unit_by_role=altitude_unit_by_role,
    )


def load_mapping(platform: PlatformType) -> SavedMapping | None:
    """The saved mapping for one platform, or None if nothing has been saved
    yet.

    A corrupt or unreadable file is treated as "nothing saved" rather than
    raising: the mapping screen can always be used to write a fresh one, and
    failing the whole upload over it would leave no way back.
    """
    # Falls back to the file written under an old platform id (or the
    # pre-multi-platform bare file) until the first save — see platform_ids.py.
    path = platform_store_read_path(STORE_PATH, normalize_platform_id(platform))
    try:
        text = path.read_text(encoding="utf-8")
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
    raw_units = data.get("altitudeUnitByRole")
    altitude_unit_by_role = (
        {r: u for r, u in raw_units.items() if r in ALTITUDE_UNIT_ROLE_IDS and u == "m"}
        if isinstance(raw_units, dict) else {}
    )

    return SavedMapping(
        role_by_column=cleaned,
        ignored_columns=[c for c in ignored if isinstance(c, str)] if isinstance(ignored, list) else [],
        altitude_unit_by_role=altitude_unit_by_role,
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def clear_mapping(platform: PlatformType) -> bool:
    """Deletes the saved mapping for one platform. Returns whether there was
    one to delete, so the caller can tell "cleared" from "nothing was there"."""
    cleared = False
    try:
        _platform_path(platform).unlink()
        cleared = True
    except FileNotFoundError:
        pass
    # Also drop any legacy file (old platform id, or the bare
    # pre-multi-platform file), or the next load_mapping would resurrect it via
    # the migration fallback above.
    if remove_legacy_platform_files(STORE_PATH, normalize_platform_id(platform)):
        cleared = True
    return cleared


def save_mapping(platform: PlatformType, mapping: SavedMapping) -> SavedMapping:
    mapping.updated_at = int(time.time())
    path = _platform_path(platform)
    path.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written mapping behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(mapping.to_json(), fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, path)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    # The data now lives under the current id; drop any legacy copy so it
    # can't be read again (platform_ids.py).
    remove_legacy_platform_files(STORE_PATH, normalize_platform_id(platform))
    return mapping
