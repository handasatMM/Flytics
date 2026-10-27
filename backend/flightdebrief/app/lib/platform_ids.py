"""
The Flight Debrief platform ids, and the one place that knows their old names.

The ids were renamed from descriptive English to the platforms' own names:

    fixedWing -> kokhav   (כוכב)
    rotary    -> shoval   (שובל)
    jet       -> zeek     (זיק)
    sahron    -> saharon  (סהרון)

Data written before the rename (per-platform store files on the PVC, a
`platform` param from a stale cached frontend, a flight bundle posted back for
a PDF) still carries the old ids. Everything that reads such data goes through
`normalize_platform_id`, and every per-platform file store resolves its path
through `platform_store_read_path` — so old data keeps working with no manual
step, and is rewritten under the new id on its next save (see
`remove_legacy_platform_files`).

This module is deliberately dependency-free so it can be unit-tested without
the app's runtime deps.
"""

from __future__ import annotations

from pathlib import Path

PLATFORM_IDS: tuple[str, ...] = ("kokhav", "shoval", "zeek", "saharon")

# Old id -> new id. The ONLY place the old ids may appear in the backend.
LEGACY_PLATFORM_IDS: dict[str, str] = {
    "fixedWing": "kokhav",
    "rotary": "shoval",
    "jet": "zeek",
    "sahron": "saharon",
}

# The platform every pre-multi-platform endpoint/store implicitly meant.
DEFAULT_PLATFORM = "shoval"


def normalize_platform_id(value: object) -> object:
    """Maps an old platform id to its new one; anything else (a new id, an
    unknown string, None) is returned unchanged — so callers keep their own
    validation of unknown values. Strings are stripped first."""
    if not isinstance(value, str):
        return value
    s = value.strip()
    return LEGACY_PLATFORM_IDS.get(s, s)


def legacy_ids_for(platform: str) -> list[str]:
    """The old id(s) that now mean `platform` (usually exactly one)."""
    return [old for old, new in LEGACY_PLATFORM_IDS.items() if new == platform]


def _per_platform_path(store_path: Path, platform_id: str) -> Path:
    return store_path.with_name(f"{store_path.stem}.{platform_id}{store_path.suffix}")


def platform_store_path(store_path: Path, platform: str) -> Path:
    """Where `platform`'s file lives under the current layout:
    `<stem>.<platform><suffix>` next to the store's base path."""
    return _per_platform_path(store_path, platform)


def _legacy_paths(store_path: Path, platform: str) -> list[Path]:
    """Older locations of `platform`'s data, newest layout first:
    the per-platform file under the old id, then (for the default platform
    only) the bare pre-multi-platform file."""
    paths = [_per_platform_path(store_path, old) for old in legacy_ids_for(platform)]
    if platform == DEFAULT_PLATFORM:
        paths.append(store_path)
    return paths


def platform_store_read_path(store_path: Path, platform: str) -> Path:
    """The file to READ `platform`'s data from: the current file if it
    exists (new always wins over old), else the newest legacy file that
    exists, else the current path (which the caller will find missing).

    Read-only fallback — nothing is moved here, so two pods/threads reading at
    once can't race; the save path rewrites under the new id and then calls
    `remove_legacy_platform_files`."""
    current = platform_store_path(store_path, platform)
    if current.exists():
        return current
    for legacy in _legacy_paths(store_path, platform):
        if legacy.exists():
            return legacy
    return current


def remove_legacy_platform_files(store_path: Path, platform: str) -> bool:
    """Deletes `platform`'s legacy files. Called after a successful save
    (so the data now lives under the new id) and on clear (so a cleared store
    isn't resurrected by the read fallback). Returns whether any existed."""
    removed = False
    for legacy in _legacy_paths(store_path, platform):
        try:
            legacy.unlink()
            removed = True
        except FileNotFoundError:
            pass
        except OSError:
            # Best effort: a leftover legacy file is harmless once the current
            # file exists, because platform_store_read_path prefers it.
            pass
    return removed
