"""
Persistence for the admin-editable "codebook": human labels for a raw
column's coded/numeric values (e.g. column "flight_mode", raw value "15" ->
"אוטומטי"). Keyed by raw column name, same as column_display_names_store.py —
lets the admin pick ANY column the DB/file actually has, not only ones wired
to an app role, matching the "תרגום שמות עמודות" tab's own column source.

Applied purely at the display layer everywhere a column's raw value is shown
as text to a human (the flight-mode legend — resolved via that role's mapped
column, see FlightDebriefView.tsx — and the Personal Dashboard's raw-value
cells/graphs, which already key off the raw column name directly) — every
stat/threshold/chart/event-log computation keeps using the actual raw values
untouched, same "presentation only" split as column_display_names_store.py.

The file is a single object:

    {
      "version": 1,
      "updatedAt": 1765432100,
      "labelsByColumn": { "<raw column name>": { "<rawValue>": "<label>", ... }, ... }
    }

Same atomic-write / never-raises-on-load / per-platform-file pattern as
column_display_names_store.py.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

from app.lib.fd_types import PlatformType
from app.lib.platform_ids import (
    normalize_platform_id,
    platform_store_path,
    platform_store_read_path,
    remove_legacy_platform_files,
)

STORE_VERSION = 1

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "column_codebook.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_CODEBOOK_PATH", _DEFAULT_PATH))


def _platform_path(platform: PlatformType) -> Path:
    """One file per platform rather than one shared platform-keyed object —
    see the same note in column_mapping_store.py's _platform_path."""
    return platform_store_path(STORE_PATH, normalize_platform_id(platform))


@dataclass
class SavedCodebook:
    labels_by_column: dict[str, dict[str, str]] = field(default_factory=dict)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "labelsByColumn": self.labels_by_column,
        }


def load_codebook(platform: PlatformType) -> SavedCodebook:
    """The saved value translations for one platform, or an empty codebook if
    nothing was saved yet (or the file is missing/corrupt) — never raises,
    same reasoning as column_display_names_store.load_display_names: every
    screen that shows a column's raw value must keep working even with a
    blank/broken store."""
    # Falls back to the file written under an old platform id (or the
    # pre-multi-platform bare file) until the first save — see platform_ids.py.
    path = platform_store_read_path(STORE_PATH, normalize_platform_id(platform))
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, ValueError):
        return SavedCodebook()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return SavedCodebook()
    if not isinstance(data, dict):
        return SavedCodebook()

    labels_by_column = data.get("labelsByColumn")
    if not isinstance(labels_by_column, dict):
        return SavedCodebook()
    cleaned: dict[str, dict[str, str]] = {}
    for column, labels in labels_by_column.items():
        if not isinstance(column, str) or not isinstance(labels, dict):
            continue
        column_labels = {
            str(raw_value): str(label)
            for raw_value, label in labels.items()
            if isinstance(raw_value, str) and isinstance(label, str) and label.strip()
        }
        if column_labels:
            cleaned[column] = column_labels
    return SavedCodebook(
        labels_by_column=cleaned,
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def save_codebook(platform: PlatformType, codebook: SavedCodebook) -> SavedCodebook:
    codebook.updated_at = int(time.time())
    path = _platform_path(platform)
    path.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written file behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(codebook.to_json(), fh, ensure_ascii=False, indent=2)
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
    return codebook
