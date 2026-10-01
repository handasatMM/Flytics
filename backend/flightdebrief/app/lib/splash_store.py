"""
Persistence for the one-line "play the startup splash animation" switch shown
on the admin page.

Server-side rather than in each browser's localStorage because this is an
operator decision for the whole deployment, not a per-user taste: the same
reasoning (and the same atomic-write pattern) as pdf_map_source_store.py.
Turning it off in admin has to turn it off for everyone, which a per-browser
flag could never do.

Lives in the flightdebrief backend despite the splash being an app-level,
cross-module screen — same as towers_store.py, which backs the groundcom
module's tower list. This is the only backend the admin page talks to.

Defaults to ON, so a deployment that has never opened the admin page still
gets the intended first-run experience. A missing or corrupt file reads as
the default rather than raising: the app must always boot, and the worst case
of guessing wrong here is a 3-second animation someone can switch off.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

# Overridable so a container deployment can point at a mounted volume instead
# of the image's own (ephemeral) filesystem — same convention as
# column_mapping_store.py and pdf_map_source_store.py.
_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "splash.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_SPLASH_PATH", _DEFAULT_PATH))

DEFAULT_ENABLED = True


def load_splash_enabled() -> bool:
    """The saved setting, or the default when nothing has been saved (or the
    file is missing/unreadable) — never raises, same reasoning as
    pdf_map_source_store.load_map_source."""
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return DEFAULT_ENABLED
    enabled = data.get("enabled") if isinstance(data, dict) else None
    return enabled if isinstance(enabled, bool) else DEFAULT_ENABLED


def save_splash_enabled(enabled: bool) -> bool:
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written file behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({"enabled": enabled}, fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return enabled
