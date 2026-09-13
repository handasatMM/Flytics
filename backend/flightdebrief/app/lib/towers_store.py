"""
Persistence for the admin-configured ground-tower list — entered once on the
admin page, reused by the groundcom module's map and 3D view every session
rather than re-entered per flight (unlike the flightdebrief column mapping,
which is deliberately per-upload).

The file is a single object:

    {
      "version": 1,
      "updatedAt": 1765432100,
      "towers": [{"number": 1, "name": "...", "lat": 31.5, "lon": 34.9}, ...]
    }

Same atomic-write / never-raises-on-load pattern as column_mapping_store.py
and column_display_names_store.py.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

from app.lib.http_error import HttpError

STORE_VERSION = 1

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "towers.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_TOWERS_PATH", _DEFAULT_PATH))


@dataclass
class Tower:
    number: int
    name: str
    lat: float
    lon: float


@dataclass
class SavedTowers:
    towers: list[Tower] = field(default_factory=list)
    updated_at: int | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "towers": [asdict(t) for t in self.towers],
        }


def parse_towers_payload(payload: object) -> list[Tower]:
    """Validates an incoming towers list (from a save request) and normalizes
    it into `Tower` records. Rejected rather than silently repaired — a
    duplicate tower number would make GndStationCmd matching ambiguous, which
    is worse than refusing the save outright."""
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_BODY", "Expected an object.")
    raw_towers = payload.get("towers")
    if not isinstance(raw_towers, list):
        raise HttpError(400, "INVALID_BODY", "towers must be a list.")

    towers: list[Tower] = []
    seen_numbers: set[int] = set()
    for i, row in enumerate(raw_towers):
        if not isinstance(row, dict):
            raise HttpError(400, "INVALID_BODY", f"Tower at index {i} must be an object.")
        number, name, lat, lon = row.get("number"), row.get("name"), row.get("lat"), row.get("lon")
        if not isinstance(number, int) or isinstance(number, bool):
            raise HttpError(400, "INVALID_BODY", f"Tower at index {i}: number must be an integer.")
        if not isinstance(name, str) or not name.strip():
            raise HttpError(400, "INVALID_BODY", f"Tower at index {i}: name must be a non-empty string.")
        if not isinstance(lat, (int, float)) or isinstance(lat, bool) or not -90 <= lat <= 90:
            raise HttpError(400, "INVALID_BODY", f"Tower at index {i}: lat must be a number in [-90, 90].")
        if not isinstance(lon, (int, float)) or isinstance(lon, bool) or not -180 <= lon <= 180:
            raise HttpError(400, "INVALID_BODY", f"Tower at index {i}: lon must be a number in [-180, 180].")
        if number in seen_numbers:
            raise HttpError(
                400, "INVALID_BODY",
                f"Tower number {number} is used more than once — each must be unique "
                "(it's what GndStationCmd is matched against).",
                {"number": number},
            )
        seen_numbers.add(number)
        towers.append(Tower(number=number, name=name, lat=float(lat), lon=float(lon)))

    return towers


def load_towers() -> SavedTowers:
    """The saved towers, or an empty list if nothing was saved yet (or the
    file is missing/corrupt) — never raises, same reasoning as every other
    store here: the admin screen and the groundcom map must keep working even
    with a blank/broken store."""
    try:
        text = STORE_PATH.read_text(encoding="utf-8")
    except (OSError, ValueError):
        return SavedTowers()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return SavedTowers()
    if not isinstance(data, dict):
        return SavedTowers()

    raw_towers = data.get("towers")
    if not isinstance(raw_towers, list):
        return SavedTowers()
    towers = [
        Tower(number=t["number"], name=t["name"], lat=float(t["lat"]), lon=float(t["lon"]))
        for t in raw_towers
        if isinstance(t, dict) and isinstance(t.get("number"), int) and isinstance(t.get("name"), str)
        and isinstance(t.get("lat"), (int, float)) and isinstance(t.get("lon"), (int, float))
    ]
    return SavedTowers(
        towers=towers,
        updated_at=data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None,
    )


def save_towers(towers: list[Tower]) -> SavedTowers:
    saved = SavedTowers(towers=towers, updated_at=int(time.time()))
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Written to a temp file in the same directory and then renamed, so an
    # interrupted write can't leave a half-written file behind — os.replace
    # is atomic within a filesystem on both POSIX and Windows.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(saved.to_json(), fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return saved
