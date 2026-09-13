"""
Persistence for admin-configured min/max limits per role — see the
"מיפוי עמודות" admin tab. When a flight's value for a thresholded role goes
outside its range for a contiguous stretch, range_exceedance.py turns that
into an event-log entry shown in the (renamed) "חריגות בגיחה" card.

The file is a single object:

    {
      "version": 1,
      "updatedAt": 1765432100,
      "thresholdsByRole": { "<role id>": {"min": number|null, "max": number|null}, ... }
    }

Same atomic-write / never-raises-on-load pattern as column_mapping_store.py.
Only meaningful for numeric roles, but not enforced here — validated against
the live role registry is deliberately loose (same reasoning as
column_mapping_store's stale-role handling): a role removed from
fd_roles.py after a threshold was saved for it should just stop applying,
not corrupt the whole store.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES

STORE_VERSION = 1

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "column_thresholds.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_THRESHOLDS_PATH", _DEFAULT_PATH))

_VALID_ROLE_IDS = {r.id for r in FLIGHTDEBRIEF_ROLES}

Bounds = dict[str, float | None]


@dataclass
class SavedThresholds:
    thresholds_by_role: dict[str, Bounds] = field(default_factory=dict)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "thresholdsByRole": self.thresholds_by_role,
        }


def _clean_bounds(raw: object) -> Bounds | None:
    if not isinstance(raw, dict):
        return None
    min_v = raw.get("min")
    max_v = raw.get("max")
    min_v = float(min_v) if isinstance(min_v, (int, float)) else None
    max_v = float(max_v) if isinstance(max_v, (int, float)) else None
    if min_v is None and max_v is None:
        return None
    return {"min": min_v, "max": max_v}


def load_thresholds() -> SavedThresholds:
    """The saved thresholds, or an empty set if nothing was saved yet (or
    the file is missing/corrupt) — never raises."""
    try:
        text = STORE_PATH.read_text(encoding="utf-8")
    except (OSError, ValueError):
        return SavedThresholds()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return SavedThresholds()
    if not isinstance(data, dict):
        return SavedThresholds()

    thresholds_by_role = data.get("thresholdsByRole")
    if not isinstance(thresholds_by_role, dict):
        return SavedThresholds()
    cleaned: dict[str, Bounds] = {}
    for role_id, bounds in thresholds_by_role.items():
        if role_id not in _VALID_ROLE_IDS:
            continue
        clean = _clean_bounds(bounds)
        if clean is not None:
            cleaned[role_id] = clean
    return SavedThresholds(
        thresholds_by_role=cleaned,
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def save_thresholds(thresholds: SavedThresholds) -> SavedThresholds:
    thresholds.updated_at = int(time.time())
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(thresholds.to_json(), fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return thresholds
