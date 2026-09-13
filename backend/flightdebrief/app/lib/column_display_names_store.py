"""
Persistence for the admin-editable Hebrew display name shown for a column,
by the column's raw source name — the same identity used as the key in a
flight bundle's `columnsByName` (see build_flight_bundle.py), whether or not
that column happens to be mapped to a role. Applied purely at the display
layer everywhere a column name is shown to the user (Personal Dashboard,
the pop-out chart panel, the PDF report, and the admin mapping screen's own
column picker) — the app keeps using the raw name internally everywhere
else, this is presentation only.

The file is a single object:

    {
      "version": 1,
      "updatedAt": 1765432100,
      "labelByColumn": { "<raw column name>": "<Hebrew label>", ... }
    }

Same atomic-write / never-raises-on-load pattern as column_mapping_store.py.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

STORE_VERSION = 1

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "column_display_names.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_DISPLAY_NAMES_PATH", _DEFAULT_PATH))


@dataclass
class SavedDisplayNames:
    label_by_column: dict[str, str] = field(default_factory=dict)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "labelByColumn": self.label_by_column,
        }


def load_display_names() -> SavedDisplayNames:
    """The saved overrides, or an empty set if nothing was saved yet (or the
    file is missing/corrupt) — never raises, same reasoning as
    column_mapping_store.load_mapping: every column-name-displaying screen
    must keep working even with a blank/broken store."""
    try:
        text = STORE_PATH.read_text(encoding="utf-8")
    except (OSError, ValueError):
        return SavedDisplayNames()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return SavedDisplayNames()
    if not isinstance(data, dict):
        return SavedDisplayNames()

    label_by_column = data.get("labelByColumn")
    if not isinstance(label_by_column, dict):
        return SavedDisplayNames()
    cleaned = {
        str(k): str(v)
        for k, v in label_by_column.items()
        if isinstance(k, str) and isinstance(v, str) and v.strip()
    }
    return SavedDisplayNames(
        label_by_column=cleaned,
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def save_display_names(names: SavedDisplayNames) -> SavedDisplayNames:
    names.updated_at = int(time.time())
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written file behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(names.to_json(), fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return names
