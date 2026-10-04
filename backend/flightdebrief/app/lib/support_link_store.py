"""
Persistence for the support link shown in the landing page's footer.

Server-side rather than hardcoded because where "support" points is a
per-deployment fact — a helpdesk URL on one site, a mailto: or an internal
wiki on another — and nobody should need a rebuild to change it. Same atomic
write and same never-raises reads as pdf_map_source_store.py and
splash_store.py.

Empty by default: an unconfigured deployment renders no link at all, rather
than a dead one pointing somewhere that does not exist.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

# Overridable so a container deployment can point at a mounted volume instead
# of the image's own (ephemeral) filesystem — same convention as the other
# small admin stores alongside this one.
_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "support_link.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_SUPPORT_LINK_PATH", _DEFAULT_PATH))

# Anything else — javascript:, data:, file: — is refused rather than stored: the
# value is rendered straight into an anchor's href on a page every user of the
# app lands on, and the admin screen has no authentication in front of it.
ALLOWED_SCHEMES = ("http://", "https://", "mailto:")

MAX_LENGTH = 2000


def is_allowed(url: str) -> bool:
    text = url.strip()
    if not text or len(text) > MAX_LENGTH:
        return False
    return text.lower().startswith(ALLOWED_SCHEMES)


def load_support_link() -> str:
    """The saved link, or "" when nothing has been saved (or the file is
    missing/unreadable) — never raises, same reasoning as the sibling stores.
    Re-validated on the way out so a hand-edited file cannot smuggle in a
    scheme the PUT would have refused."""
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    url = data.get("url") if isinstance(data, dict) else None
    if not isinstance(url, str) or not is_allowed(url):
        return ""
    return url.strip()


def save_support_link(url: str) -> str:
    text = url.strip()
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written file behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({"url": text}, fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return text
