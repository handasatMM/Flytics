"""
Persistence for the satcom module's platform list.

Each platform has a fixed id (what saved data and, later, permission grants
refer to), a display name the owner can rename from the admin screen, and a
data format saying how its files are read:

  single     one aircraft per file (the original satcom behaviour)
  multiTail  many aircraft per file, told apart by a tail-id column
             (Terminal_Long_ID in the NMS telemetry)

Same atomic write and same never-raises reads as support_link_store.py.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "satcom_platforms.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_SATCOM_PLATFORMS_PATH", _DEFAULT_PATH))

FORMATS = ("single", "multiTail")
MAX_PLATFORMS = 20
MAX_NAME_LENGTH = 60
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")

DEFAULT_PLATFORMS: list[dict[str, str]] = [
    {"id": "platform1", "name": "platform1", "format": "single"},
    {"id": "platform2", "name": "platform2", "format": "multiTail"},
]


def validate_platforms(value: Any) -> list[dict[str, str]] | str:
    """The cleaned list, or a Hebrew error message for the admin screen."""
    if not isinstance(value, list) or not value:
        return "נדרשת לפחות פלטפורמה אחת."
    if len(value) > MAX_PLATFORMS:
        return f"ניתן להגדיר עד {MAX_PLATFORMS} פלטפורמות."
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, dict):
            return "רשומת פלטפורמה לא תקינה."
        pid, name, fmt = item.get("id"), item.get("name"), item.get("format")
        if not isinstance(pid, str) or not _ID_RE.match(pid):
            return "מזהה פלטפורמה לא תקין."
        if pid in seen:
            return f"המזהה {pid} מופיע פעמיים."
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > MAX_NAME_LENGTH:
            return f"שם תצוגה חייב להכיל 1–{MAX_NAME_LENGTH} תווים."
        if fmt not in FORMATS:
            return "פורמט נתונים לא תקין."
        seen.add(pid)
        out.append({"id": pid, "name": name.strip(), "format": fmt})
    return out


def load_platforms() -> list[dict[str, str]]:
    """The saved list, or the two defaults when nothing valid is saved."""
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return [dict(p) for p in DEFAULT_PLATFORMS]
    cleaned = validate_platforms(data.get("platforms") if isinstance(data, dict) else None)
    if isinstance(cleaned, str):
        return [dict(p) for p in DEFAULT_PLATFORMS]
    return cleaned


def save_platforms(platforms: list[dict[str, str]]) -> list[dict[str, str]]:
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({"platforms": platforms}, fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise
    return platforms
