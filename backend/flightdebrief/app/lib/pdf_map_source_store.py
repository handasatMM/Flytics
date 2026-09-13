"""
Persistence for which basemap the printable flight-debrief PDF report uses —
the offline tiles, or one of the configured WMS base layers (see
map_config_route.py), addressed by its `name`.

Deliberately separate from map_config_route.py: that route is stateless by
design (env-var only, no on-disk store, no admin screen — see its own
docstring), because a WMS URL carries nothing worth persisting server-side
beyond the env var itself. This setting is different — it is an operator
choice ("always print with X"), independent of the env var's contents and of
whatever any individual user happens to have toggled on screen — so it gets
its own small store, following the same atomic-write pattern as
column_mapping_store.py.

Not validated against the live FLYTICS_WMS_LAYERS_JSON layer list: if a saved
name no longer matches a configured layer (e.g. after a redeploy changed the
layer set), the frontend's own fallback handles it — it just can't find that
base layer to switch to and falls back to whatever is already active, exactly
like an unreadable/missing store file below. A report must never fail to
generate over this.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

# Overridable so a container deployment can point at a mounted volume instead
# of the image's own (ephemeral) filesystem — same convention as
# column_mapping_store.py.
_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "report_map_source.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_REPORT_MAP_SOURCE_PATH", _DEFAULT_PATH))

DEFAULT_SOURCE = "offline"


def load_map_source() -> str:
    """The saved source, or the offline default if nothing was saved (or the
    file is missing/corrupt) — never raises, same reasoning as
    column_mapping_store.load_mapping."""
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return DEFAULT_SOURCE
    source = data.get("source") if isinstance(data, dict) else None
    return source if isinstance(source, str) and source.strip() else DEFAULT_SOURCE


def save_map_source(source: str) -> str:
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written file behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({"source": source}, fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return source
