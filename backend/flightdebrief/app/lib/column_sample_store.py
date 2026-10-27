"""
Persistence for the last column sample read from the database — so reading
columns is a ONE-TIME action, not something the admin has to repeat every
time they want to open the "שמות בעברית" or "מיפוי עמודות" tab. Both tabs
read the same saved sample; only pressing "קרא עמודות" again (e.g. because
the source schema changed) hits the database and overwrites it.

Deliberately stores only the parts of a profile response that actually came
from the database (file name, row count, headers, per-column type/examples).
`roles` and `savedMapping` are NEVER persisted here — they're recomputed
fresh from the live role registry / live saved mapping on every read, so a
remembered sample can never show a stale role list or a stale wiring status.

The file is a single object:

    {
      "version": 1,
      "updatedAt": 1765432100,
      "fileName": "...", "encodingUsed": "utf-8", "rowCount": 500,
      "headers": [...], "columns": [...]
    }

Same atomic-write / never-raises-on-load pattern as every other store here.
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

# This bare path is also the pre-multi-platform LEGACY file (see
# _platform_path/load_column_sample below) — the default platform (see
# platform_ids.py) transparently keeps reading it until its first save under
# the per-platform layout.
_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "column_sample.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_COLUMN_SAMPLE_PATH", _DEFAULT_PATH))


def _platform_path(platform: PlatformType) -> Path:
    """One file per platform rather than one shared platform-keyed object —
    see the same note in column_mapping_store.py's _platform_path."""
    return platform_store_path(STORE_PATH, normalize_platform_id(platform))


@dataclass
class SavedColumnSample:
    file_name: str
    encoding_used: str
    row_count: int
    headers: list[str] = field(default_factory=list)
    columns: list[dict[str, object]] = field(default_factory=list)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "fileName": self.file_name,
            "encodingUsed": self.encoding_used,
            "rowCount": self.row_count,
            "headers": self.headers,
            "columns": self.columns,
        }


def load_column_sample(platform: PlatformType) -> SavedColumnSample | None:
    """The last-saved column sample for one platform, or None if nothing was
    ever read (or the file is missing/corrupt) — never raises."""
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

    headers = data.get("headers")
    columns = data.get("columns")
    if not isinstance(headers, list) or not isinstance(columns, list):
        return None

    return SavedColumnSample(
        file_name=str(data.get("fileName", "")),
        encoding_used=str(data.get("encodingUsed", "utf-8")),
        row_count=data.get("rowCount") if isinstance(data.get("rowCount"), int) else 0,
        headers=[h for h in headers if isinstance(h, str)],
        columns=[c for c in columns if isinstance(c, dict)],
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def save_column_sample(platform: PlatformType, sample: SavedColumnSample) -> SavedColumnSample:
    sample.updated_at = int(time.time())
    path = _platform_path(platform)
    path.parent.mkdir(parents=True, exist_ok=True)

    fd, tmp_path = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(sample.to_json(), fh, ensure_ascii=False, indent=2)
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
    return sample
