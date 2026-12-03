"""
Persistence for the satcom module's saved column connections ("חיבור"), one
per satcom platform.

A connection is the answer to the column window — for each column of the
platform's files, the role it plays, "extra" (kept under its own name) or
"ignore" — plus the columns themselves (name, detected type, a few example
values) so the window can be reopened for editing without a file at hand.

Saved once by a satcom manager; every later upload of that platform's files
uses it without asking. Same atomic write and never-raises reads as
satcom_platforms_store.py.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import time
from pathlib import Path
from typing import Any

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "satcom_mappings.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_SATCOM_MAPPINGS_PATH", _DEFAULT_PATH))

MAX_COLUMNS = 500
MAX_NAME = 200
MAX_EXAMPLES = 5
MAX_EXAMPLE_LEN = 200
_PLATFORM_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
_CHOICE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,39}$")
_TYPES = ("numeric", "angle_deg", "timestamp", "date", "categorical", "text", "boolean")


def valid_platform(platform: Any) -> bool:
    return isinstance(platform, str) and bool(_PLATFORM_RE.match(platform))


def _clean_column(item: Any) -> dict[str, Any] | None:
    if not isinstance(item, dict):
        return None
    name = item.get("name")
    if not isinstance(name, str) or not name or len(name) > MAX_NAME:
        return None
    t = item.get("inferredType")
    out: dict[str, Any] = {"name": name, "inferredType": t if t in _TYPES else "text"}
    ex = item.get("examples")
    out["examples"] = [str(e)[:MAX_EXAMPLE_LEN] for e in ex[:MAX_EXAMPLES]] if isinstance(ex, list) else []
    rng = item.get("numericRange")
    if isinstance(rng, dict) and all(isinstance(rng.get(k), (int, float)) for k in ("min", "max")):
        out["numericRange"] = {"min": float(rng["min"]), "max": float(rng["max"])}
    return out


def validate_mapping(value: Any) -> dict[str, Any] | str:
    """The cleaned connection, or a Hebrew error message."""
    if not isinstance(value, dict):
        return "חיבור לא תקין."
    raw_cols = value.get("columns")
    raw_choices = value.get("choices")
    if not isinstance(raw_cols, list) or not raw_cols or len(raw_cols) > MAX_COLUMNS:
        return "רשימת העמודות בחיבור לא תקינה."
    if not isinstance(raw_choices, dict):
        return "בחירות החיבור לא תקינות."
    columns = []
    seen: set[str] = set()
    for item in raw_cols:
        col = _clean_column(item)
        if col is None or col["name"] in seen:
            return "רשימת העמודות בחיבור לא תקינה."
        seen.add(col["name"])
        columns.append(col)
    choices: dict[str, str] = {}
    used_roles: set[str] = set()
    for name, choice in raw_choices.items():
        if name not in seen:
            continue
        if not isinstance(choice, str) or not _CHOICE_RE.match(choice):
            return f"בחירה לא תקינה לעמודה {name}."
        if choice not in ("extra", "ignore"):
            if choice in used_roles:
                return f"התפקיד {choice} משויך ליותר מעמודה אחת."
            used_roles.add(choice)
        choices[name] = choice
    return {"columns": columns, "choices": choices}


def _read() -> dict[str, Any]:
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    platforms = data.get("platforms") if isinstance(data, dict) else None
    return platforms if isinstance(platforms, dict) else {}


def load_mapping(platform: str) -> dict[str, Any] | None:
    entry = _read().get(platform)
    if not isinstance(entry, dict):
        return None
    cleaned = validate_mapping(entry)
    if isinstance(cleaned, str):
        return None
    return {**cleaned, "updatedAt": entry.get("updatedAt"), "updatedBy": entry.get("updatedBy")}


def save_mapping(platform: str, mapping: dict[str, Any], updated_by: str | None) -> dict[str, Any]:
    entry = {**mapping, "updatedAt": int(time.time() * 1000), "updatedBy": updated_by}
    platforms = _read()
    platforms[platform] = entry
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
    return entry
